#pragma once

#include "CoreMinimal.h"
#include "AdsTypes.h"

class FAdsHttpClient;

/**
 * Downloads creative renditions to Saved/Ads/Cache/{sha256}.{ext}, verifies the
 * SHA-256 before anything is played, and evicts least recently used files above
 * the size cap. A creative is never played until verified.
 */
class INGAMEADS_API FAdsCreativeCache
{
public:
	FAdsCreativeCache(FString InDir, int64 InMaxBytes);

	/** Calls Done(true, path, load_ms) when the file is on disk and verified, or Done(false, error_code, load_ms). */
	void Fetch(FAdsHttpClient& Http, const FAdsServedAd& Ad, float TimeoutSeconds, TFunction<void(bool bOk, const FString& PathOrError, int32 LoadMs)> Done);

	FString PathFor(const FAdsServedAd& Ad) const;
	void Evict();
	static void EvictDir(const FString& Dir, int64 MaxBytes);

private:
	FString Dir;
	int64 MaxBytes;
};
