#include "AdsHttp.h"
#include "AdsCrypto.h"
#include "AdsTypes.h"
#include "HttpModule.h"
#include "Interfaces/IHttpRequest.h"
#include "Interfaces/IHttpResponse.h"
#include "Misc/Compression.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"

FAdsHttpClient::FAdsHttpClient(FString InBaseUrl, FString InBuildKey, FString InSecret)
	: BaseUrl(MoveTemp(InBaseUrl)), BuildKey(MoveTemp(InBuildKey)), Secret(MoveTemp(InSecret))
{
	BaseUrl.RemoveFromEnd(TEXT("/"));
}

bool FAdsHttpClient::Gzip(const TArray<uint8>& In, TArray<uint8>& Out)
{
	int32 Size = FCompression::CompressMemoryBound(NAME_Gzip, In.Num());
	Out.SetNumUninitialized(Size);
	if (!FCompression::CompressMemory(NAME_Gzip, Out.GetData(), Size, In.GetData(), In.Num()))
	{
		Out.Reset();
		return false;
	}
	Out.SetNum(Size);
	return true;
}

void FAdsHttpClient::Get(const FString& PathWithQuery, const FString& IfNoneMatch, float Timeout, FAdsHttpCallback Done)
{
	Send(TEXT("GET"), PathWithQuery, {}, false, IfNoneMatch, Timeout, MoveTemp(Done));
}

void FAdsHttpClient::PostJson(const FString& Path, const FString& JsonBody, float Timeout, FAdsHttpCallback Done)
{
	FTCHARToUTF8 Utf8(*JsonBody);
	TArray<uint8> Raw(reinterpret_cast<const uint8*>(Utf8.Get()), Utf8.Length());
	TArray<uint8> Zipped;
	if (Raw.Num() > 1024 && Gzip(Raw, Zipped))
	{
		Send(TEXT("POST"), Path, Zipped, true, FString(), Timeout, MoveTemp(Done));
	}
	else
	{
		Send(TEXT("POST"), Path, Raw, false, FString(), Timeout, MoveTemp(Done));
	}
}

void FAdsHttpClient::Send(const FString& Method, const FString& PathWithQuery, const TArray<uint8>& Body, bool bGzipped, const FString& IfNoneMatch, float Timeout, FAdsHttpCallback Done)
{
	const TSharedRef<IHttpRequest, ESPMode::ThreadSafe> Req = FHttpModule::Get().CreateRequest();
	const FString Ts = FString::Printf(TEXT("%lld"), AdsNowMs());
	Req->SetURL(BaseUrl + PathWithQuery);
	Req->SetVerb(Method);
	Req->SetTimeout(Timeout);
	Req->SetHeader(TEXT("X-Ads-Key"), BuildKey);
	Req->SetHeader(TEXT("X-Ads-Timestamp"), Ts);
	Req->SetHeader(TEXT("X-Ads-Signature"), AdsCrypto::SignRequest(Secret, Ts, Method, PathWithQuery, Body));
	if (!IfNoneMatch.IsEmpty()) Req->SetHeader(TEXT("If-None-Match"), IfNoneMatch);
	if (Body.Num())
	{
		Req->SetHeader(TEXT("Content-Type"), TEXT("application/json"));
		if (bGzipped) Req->SetHeader(TEXT("Content-Encoding"), TEXT("gzip"));
		Req->SetContent(Body);
	}
	Req->OnProcessRequestComplete().BindLambda([Done = MoveTemp(Done)](FHttpRequestPtr, FHttpResponsePtr Resp, bool bOk)
	{
		FAdsHttpResult R;
		if (bOk && Resp.IsValid())
		{
			R.Status = Resp->GetResponseCode();
			R.ETag = Resp->GetHeader(TEXT("ETag"));
			R.Body = Resp->GetContentAsString();
			if (!R.Body.IsEmpty())
			{
				const TSharedRef<TJsonReader<>> Reader = TJsonReaderFactory<>::Create(R.Body);
				FJsonSerializer::Deserialize(Reader, R.Json);
			}
		}
		Done(R);
	});
	Req->ProcessRequest();
}

void FAdsHttpClient::Download(const FString& Url, float Timeout, TFunction<void(int32, const TArray<uint8>&)> Done)
{
	const TSharedRef<IHttpRequest, ESPMode::ThreadSafe> Req = FHttpModule::Get().CreateRequest();
	Req->SetURL(Url);
	Req->SetVerb(TEXT("GET"));
	Req->SetTimeout(Timeout);
	Req->OnProcessRequestComplete().BindLambda([Done = MoveTemp(Done)](FHttpRequestPtr, FHttpResponsePtr Resp, bool bOk)
	{
		static const TArray<uint8> Empty;
		if (bOk && Resp.IsValid()) Done(Resp->GetResponseCode(), Resp->GetContent());
		else Done(0, Empty);
	});
	Req->ProcessRequest();
}
