#pragma once

#include "CoreMinimal.h"
#include "Engine/DeveloperSettings.h"
#include "Engine/EngineTypes.h"
#include "AdsSettings.generated.h"

/** Project Settings > Plugins > In-Game Ads. Saved to DefaultGame.ini. */
UCLASS(Config = Game, DefaultConfig, meta = (DisplayName = "In-Game Ads"))
class INGAMEADS_API UAdsSettings : public UDeveloperSettings
{
	GENERATED_BODY()

public:
	UAdsSettings();

	virtual FName GetCategoryName() const override { return TEXT("Plugins"); }

	UPROPERTY(Config, EditAnywhere, Category = "Backend") FString GameId = TEXT("blind_sight");
	/** e.g. https://ads-api.<studio-domain> (no trailing /v1). Per environment. */
	UPROPERTY(Config, EditAnywhere, Category = "Backend") FString ApiBaseUrl = TEXT("http://127.0.0.1:8787");
	/** Build id registered in the console, e.g. bs-1.2.1-win64-shipping-4907. Injected by CI. */
	UPROPERTY(Config, EditAnywhere, Category = "Backend") FString BuildId;
	/** Public build key (X-Ads-Key). Injected by CI, never committed. */
	UPROPERTY(Config, EditAnywhere, Category = "Backend") FString BuildKey;
	/** HMAC signing secret. Injected by CI into the packaged config, never committed. */
	UPROPERTY(Config, EditAnywhere, Category = "Backend", meta = (PasswordField = true)) FString SigningSecret;
	/** Wire platform name: pc, ps, xbox, switch, ios, android. */
	UPROPERTY(Config, EditAnywhere, Category = "Backend") FString Platform = TEXT("pc");

	UPROPERTY(Config, EditAnywhere, Category = "Measurement", meta = (ClampMin = "0.05", ClampMax = "1.0")) float SampleIntervalSeconds = 0.1f;
	/** Trace channel for occlusion. Create a dedicated "AdVisibility" channel that ignores triggers and glass. */
	UPROPERTY(Config, EditAnywhere, Category = "Measurement") TEnumAsByte<ECollisionChannel> OcclusionChannel = ECC_Visibility;
	/** At most this many placements get occlusion traces per pass (9 traces each), closest first. */
	UPROPERTY(Config, EditAnywhere, Category = "Measurement") int32 MaxTracedPlacementsPerPass = 32;

	UPROPERTY(Config, EditAnywhere, Category = "Upload") float UploadIntervalSeconds = 20.f;
	UPROPERTY(Config, EditAnywhere, Category = "Upload") int32 MaxQueueMB = 20;
	UPROPERTY(Config, EditAnywhere, Category = "Upload") int32 MaxQueueAgeHours = 72;

	UPROPERTY(Config, EditAnywhere, Category = "Creatives") int32 MaxCreativeCacheMB = 500;
	/** Ad requests and creative loads time out after this; the slot falls back to house content. */
	UPROPERTY(Config, EditAnywhere, Category = "Creatives") float AdRequestTimeoutSeconds = 2.f;
	/** Ads per TV/radio slot requested at level load. */
	UPROPERTY(Config, EditAnywhere, Category = "Creatives") int32 AdsPerMediaSlot = 4;

	/** Off by default so PIE sessions do not pollute data. */
	UPROPERTY(Config, EditAnywhere, Category = "Debug") bool bEnableInEditor = false;
};
