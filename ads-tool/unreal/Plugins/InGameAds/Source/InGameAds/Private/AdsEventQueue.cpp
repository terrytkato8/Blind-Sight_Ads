#include "AdsEventQueue.h"
#include "AdsTypes.h"
#include "AdsCrypto.h"
#include "HAL/FileManager.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Dom/JsonObject.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"
#include "Policies/CondensedJsonPrintPolicy.h"

FAdsEventQueue::FAdsEventQueue(const FString& InDir, int64 InMaxBytes, int32 InMaxAgeHours)
	: Dir(InDir), MaxBytes(InMaxBytes), MaxAgeHours(InMaxAgeHours)
{
	IFileManager::Get().MakeDirectory(*Dir, true);
	JournalPath = FPaths::Combine(Dir, AdsCrypto::UuidV7(AdsNowMs()) + TEXT(".jsonl"));
}

void FAdsEventQueue::Add(FString EventJson, int64 ClientTsMs)
{
	TotalBytes += EventJson.Len();
	Pending.Add({ MoveTemp(EventJson), ClientTsMs });
	bDirty = true;
	Enforce();
}

TArray<FString> FAdsEventQueue::Peek(int32 MaxEvents) const
{
	TArray<FString> Out;
	for (int32 i = 0; i < Pending.Num() && i < MaxEvents; ++i) Out.Add(Pending[i].Json);
	return Out;
}

void FAdsEventQueue::Ack(int32 N)
{
	N = FMath::Min(N, Pending.Num());
	for (int32 i = 0; i < N; ++i) TotalBytes -= Pending[i].Json.Len();
	Pending.RemoveAt(0, N);
	bDirty = true;
}

void FAdsEventQueue::Enforce()
{
	const int64 Cutoff = AdsNowMs() - int64(MaxAgeHours) * 3600000;
	int32 Drop = 0;
	int64 Bytes = TotalBytes;
	while (Drop < Pending.Num() && (Bytes > MaxBytes || Pending[Drop].ClientTs < Cutoff))
	{
		Bytes -= Pending[Drop].Json.Len();
		++Drop;
	}
	if (Drop > 0)
	{
		UE_LOG(LogInGameAds, Warning, TEXT("Event queue over limits, dropping %d oldest events"), Drop);
		Ack(Drop);
	}
}

void FAdsEventQueue::Persist()
{
	if (!bDirty) return;
	bDirty = false;
	if (Pending.Num() == 0)
	{
		IFileManager::Get().Delete(*JournalPath, false, true, true);
		return;
	}
	TArray<FString> Lines;
	Lines.Reserve(Pending.Num());
	for (const FItem& I : Pending) Lines.Add(I.Json);
	const FString Tmp = JournalPath + TEXT(".tmp");
	if (FFileHelper::SaveStringArrayToFile(Lines, *Tmp, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM))
	{
		IFileManager::Get().Move(*JournalPath, *Tmp, true, true);
	}
}

void FAdsEventQueue::LoadPrevious()
{
	TArray<FString> Files;
	IFileManager::Get().FindFiles(Files, *FPaths::Combine(Dir, TEXT("*.jsonl")), true, false);
	for (const FString& Name : Files)
	{
		const FString Path = FPaths::Combine(Dir, Name);
		if (Path == JournalPath) continue;
		TArray<FString> Lines;
		if (FFileHelper::LoadFileToStringArray(Lines, *Path))
		{
			for (FString& L : Lines)
			{
				if (L.IsEmpty()) continue;
				TSharedPtr<FJsonObject> Obj;
				const TSharedRef<TJsonReader<>> Reader = TJsonReaderFactory<>::Create(L);
				if (FJsonSerializer::Deserialize(Reader, Obj) && Obj.IsValid())
				{
					Add(MoveTemp(L), int64(Obj->GetNumberField(TEXT("client_ts"))));
				}
			}
		}
		IFileManager::Get().Delete(*Path, false, true, true);
	}
	UE_LOG(LogInGameAds, Log, TEXT("Loaded %d queued events from earlier sessions"), Pending.Num());
}

void FAdsEventQueue::StripPlayerIds()
{
	for (FItem& I : Pending)
	{
		TSharedPtr<FJsonObject> Obj;
		const TSharedRef<TJsonReader<>> Reader = TJsonReaderFactory<>::Create(I.Json);
		if (!FJsonSerializer::Deserialize(Reader, Obj) || !Obj.IsValid()) continue;
		Obj->SetField(TEXT("player_id"), MakeShared<FJsonValueNull>());
		TSharedPtr<FJsonObject> Consent = Obj->GetObjectField(TEXT("consent"));
		if (Consent.IsValid()) Consent->SetBoolField(TEXT("ad_tracking"), false);
		FString Out;
		const TSharedRef<TJsonWriter<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>> W = TJsonWriterFactory<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>::Create(&Out);
		FJsonSerializer::Serialize(Obj.ToSharedRef(), W);
		TotalBytes += Out.Len() - I.Json.Len();
		I.Json = MoveTemp(Out);
	}
	bDirty = true;
}

void FAdsEventQueue::DumpToLog() const
{
	UE_LOG(LogInGameAds, Log, TEXT("Ads queue: %d events, %lld bytes, journal %s"), Pending.Num(), TotalBytes, *JournalPath);
	for (int32 i = 0; i < Pending.Num() && i < 50; ++i) UE_LOG(LogInGameAds, Log, TEXT("  %s"), *Pending[i].Json);
}
