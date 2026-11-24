#include "AdsCreativeCache.h"
#include "AdsCrypto.h"
#include "AdsHttp.h"
#include "HAL/FileManager.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"

FAdsCreativeCache::FAdsCreativeCache(FString InDir, int64 InMaxBytes) : Dir(MoveTemp(InDir)), MaxBytes(InMaxBytes)
{
	IFileManager::Get().MakeDirectory(*Dir, true);
}

FString FAdsCreativeCache::PathFor(const FAdsServedAd& Ad) const
{
	return FPaths::Combine(Dir, Ad.Sha256.ToLower() + TEXT(".") + Ad.Extension());
}

void FAdsCreativeCache::Fetch(FAdsHttpClient& Http, const FAdsServedAd& Ad, float Timeout, TFunction<void(bool, const FString&, int32)> Done)
{
	const double Start = FPlatformTime::Seconds();
	const FString Path = PathFor(Ad);
	if (IFileManager::Get().FileExists(*Path))
	{
		IFileManager::Get().SetTimeStamp(*Path, FDateTime::UtcNow()); // LRU touch
		Done(true, Path, int32((FPlatformTime::Seconds() - Start) * 1000));
		return;
	}
	if (Ad.Url.IsEmpty() || Ad.Sha256.Len() != 64)
	{
		Done(false, TEXT("bad_rendition"), 0);
		return;
	}
	const FString Expected = Ad.Sha256.ToLower();
	const FString CacheDir = Dir;
	const int64 Max = MaxBytes;
	// Captures copies, not this: the cache may be gone when the download finishes.
	Http.Download(Ad.Url, Timeout, [CacheDir, Max, Path, Expected, Start, Done = MoveTemp(Done)](int32 Status, const TArray<uint8>& Bytes)
	{
		const int32 LoadMs = int32((FPlatformTime::Seconds() - Start) * 1000);
		if (Status == 0) { Done(false, TEXT("http_timeout"), LoadMs); return; }
		if (Status != 200) { Done(false, FString::Printf(TEXT("http_%d"), Status), LoadMs); return; }
		if (AdsCrypto::ToHex(AdsCrypto::Sha256(Bytes)) != Expected) { Done(false, TEXT("sha_mismatch"), LoadMs); return; }
		if (!FFileHelper::SaveArrayToFile(Bytes, *Path)) { Done(false, TEXT("disk_write_failed"), LoadMs); return; }
		EvictDir(CacheDir, Max);
		Done(true, Path, LoadMs);
	});
}

void FAdsCreativeCache::Evict() { EvictDir(Dir, MaxBytes); }

void FAdsCreativeCache::EvictDir(const FString& Dir, int64 MaxBytes)
{
	struct FEntry { FString Path; int64 Size; FDateTime Ts; };
	TArray<FEntry> Entries;
	int64 Total = 0;
	IFileManager::Get().IterateDirectoryStat(*Dir, [&](const TCHAR* Path, const FFileStatData& Stat)
	{
		if (!Stat.bIsDirectory)
		{
			Entries.Add({ Path, Stat.FileSize, Stat.ModificationTime });
			Total += Stat.FileSize;
		}
		return true;
	});
	if (Total <= MaxBytes) return;
	Entries.Sort([](const FEntry& A, const FEntry& B) { return A.Ts < B.Ts; });
	for (const FEntry& E : Entries)
	{
		if (Total <= MaxBytes) break;
		if (IFileManager::Get().Delete(*E.Path, false, true, true)) Total -= E.Size;
	}
}
