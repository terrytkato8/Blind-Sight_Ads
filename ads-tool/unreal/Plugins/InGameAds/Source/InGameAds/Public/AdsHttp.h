#pragma once

#include "CoreMinimal.h"
#include "Dom/JsonObject.h"

/** Result of one game-API call. Status 0 means the request never reached the server (offline, timeout). */
struct FAdsHttpResult
{
	int32 Status = 0;
	TSharedPtr<FJsonObject> Json;
	FString ETag;
	FString Body;
};
using FAdsHttpCallback = TFunction<void(const FAdsHttpResult&)>;

/**
 * Signed client for the game-facing API (GET /v1/config, POST /v1/ad-requests, /v1/events, /v1/consent).
 * Bodies over 1 KB are gzip-compressed; the signature covers the bytes as sent.
 */
class INGAMEADS_API FAdsHttpClient
{
public:
	FAdsHttpClient(FString InBaseUrl, FString InBuildKey, FString InSecret);

	void Get(const FString& PathWithQuery, const FString& IfNoneMatch, float TimeoutSeconds, FAdsHttpCallback Done);
	void PostJson(const FString& Path, const FString& JsonBody, float TimeoutSeconds, FAdsHttpCallback Done);
	/** Downloads raw bytes from any URL (creative CDN). No signing. */
	void Download(const FString& Url, float TimeoutSeconds, TFunction<void(int32 Status, const TArray<uint8>& Bytes)> Done);

	static bool Gzip(const TArray<uint8>& In, TArray<uint8>& Out);

private:
	void Send(const FString& Method, const FString& PathWithQuery, const TArray<uint8>& Body, bool bGzipped, const FString& IfNoneMatch, float Timeout, FAdsHttpCallback Done);
	FString BaseUrl;
	FString BuildKey;
	FString Secret;
};
