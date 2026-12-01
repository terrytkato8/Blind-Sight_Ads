#pragma once

#include "CoreMinimal.h"
#include "Components/SceneComponent.h"
#include "AdsTypes.h"
#include "AdsExposure.h"
#include "AdPlacementComponent.generated.h"

class UMediaPlayer;
class UMediaTexture;
class UMediaSoundComponent;
class UMaterialInstanceDynamic;
class UMeshComponent;
class UTexture;
class UAdsSubsystem;

DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(FAdBreakEvent, UAdPlacementComponent*, Placement);

/**
 * Add to any actor that carries an ad: a poster mesh, a branded can, a TV, a radio.
 * The component's transform marks the centre of the ad face, with +X as the surface normal;
 * SurfaceSizeCm is the face size along local Y (width) and Z (height).
 */
UCLASS(ClassGroup = (Ads), meta = (BlueprintSpawnableComponent), HideCategories = (Mobility, LOD, Physics))
class INGAMEADS_API UAdPlacementComponent : public USceneComponent
{
	GENERATED_BODY()

public:
	UAdPlacementComponent();

	/** Stable slot id, e.g. bs_l03_diner_tv_01: lowercase, game prefix, level, location, format, index. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Ad") FName PlacementId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Ad") EAdFormat Format = EAdFormat::Placement;
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Ad") EAdSurfaceType SurfaceType = EAdSurfaceType::Prop;
	/** The ad face, in local Y/Z, centimetres. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Ad") FVector2D SurfaceSizeCm = FVector2D(100, 60);
	/** Props that can be seen from any side (cans, crates). */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Ad") bool bTwoSided = false;
	/**
	 * Round props (bottles, cans): the label band around local Z is measured as it faces the camera.
	 * SurfaceSizeCm is then (label diameter, label height); the view angle is the elevation above or below the band.
	 */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Ad") bool bCylindrical = false;
	/** True when the creative is served at runtime (TV, radio, swappable poster). False for baked-in branding. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Ad") bool bSwappable = false;

	/** Mesh whose material shows swappable textures or TV video. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Ad|Rendering", meta = (UseComponentPicker, AllowedClasses = "/Script/Engine.MeshComponent")) FComponentReference TargetMesh;
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Ad|Rendering") FName TextureParameter = TEXT("AdTexture");
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Ad|Rendering") int32 MaterialIndex = 0;

	/** TV and radio only: the media sound component that plays ad audio (with the device's attenuation). */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Ad|Audio", meta = (UseComponentPicker, AllowedClasses = "/Script/MediaAssets.MediaSoundComponent")) FComponentReference SoundOut;

	/** Baked-in placements: the creative and campaign the branding belongs to (from the console). */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Ad|Static") FString StaticCreativeId;
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Ad|Static") FString StaticCampaignId;

	/** TV/radio: start ad breaks automatically every N seconds when someone can perceive the device. 0 = game calls StartAdBreak. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Ad|Media") float AutoBreakIntervalSeconds = 0.f;
	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Ad|Media") int32 AdsPerBreak = 2;

	/** Fired when an ad break begins and ends, so the game can pause and resume the device's own content. */
	UPROPERTY(BlueprintAssignable, Category = "Ad|Media") FAdBreakEvent OnAdBreakStarted;
	UPROPERTY(BlueprintAssignable, Category = "Ad|Media") FAdBreakEvent OnAdBreakEnded;

	/**
	 * Starts an ad break if a served, verified ad is ready and the player can perceive the device
	 * (inside its attenuation radius, or the screen passes the minimum visibility gate). Returns false otherwise.
	 */
	UFUNCTION(BlueprintCallable, Category = "Ad|Media") bool StartAdBreak();
	/**
	 * The device was turned on or off. Turning off during an ad ends the play (device_off).
	 * bByLocalPlayer: the local player did it, so it counts as their interaction (false when it replicated from someone else).
	 */
	UFUNCTION(BlueprintCallable, Category = "Ad|Media") void SetPowered(bool bOn, bool bByLocalPlayer = true);
	/** Player changed channel or station. During an ad this ends the play (channel_changed). */
	UFUNCTION(BlueprintCallable, Category = "Ad|Media") void ChangeChannel();
	UFUNCTION(BlueprintCallable, Category = "Ad|Media") void NotifyVolumeChanged();

	// ── External players (YouTube embed in a web browser widget) ──

	/** True when a served ad must be played by the game's own player. ExternalId is the YouTube playlist or video id. */
	UFUNCTION(BlueprintPure, Category = "Ad|Media") bool HasExternalAd() const;
	/** The served external ad (also becomes the current creative). Empty when none was served: show house content. */
	UFUNCTION(BlueprintCallable, Category = "Ad|Media") FAdsServedAd TakeExternalAd();
	/** The external player started a video (a new one: call again for each video of a playlist). */
	UFUNCTION(BlueprintCallable, Category = "Ad|Media") void BeginExternalPlay(const FString& VideoId, float DurationSeconds);
	/** The external player stopped: completed, device_off, channel_changed or error. */
	UFUNCTION(BlueprintCallable, Category = "Ad|Media") void EndExternalPlay(const FString& EndReason);
	/** The external player reported it loaded (creative_loaded) or failed (creative_load_failed with ErrorCode). */
	UFUNCTION(BlueprintCallable, Category = "Ad|Media") void ReportExternalLoad(bool bOk, int32 LoadMs, const FString& ErrorCode);
	/** External players play audio outside the engine; audibility uses this volume (0..1) with a linear falloff to ExternalAudioRadiusCm. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Ad|Media") float ExternalVolume01 = 0.7f;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Ad|Media") float ExternalAudioRadiusCm = 900.f;
	UFUNCTION(BlueprintPure, Category = "Ad|Media") bool IsPlayingAd() const { return !CurrentPlayId.IsEmpty(); }
	UFUNCTION(BlueprintPure, Category = "Ad|Media") bool IsPowered() const { return bPowered; }

	// ── Used by UAdsSubsystem ──
	virtual void BeginPlay() override;
	virtual void EndPlay(const EEndPlayReason::Type Reason) override;
#if WITH_EDITOR
	virtual EDataValidationResult IsDataValid(class FDataValidationContext& Context) const override;
#endif

	const FString& GetAdObjectId() const { return AdObjectId; }
	FString GetCreativeId() const;
	FString GetCampaignId() const;
	const FString& GetCurrentPlayId() const { return CurrentPlayId; }
	bool IsMedia() const { return Format == EAdFormat::TV || Format == EAdFormat::Radio; }
	bool HasRenderedCreative() const { return !bSwappable || bCreativeShown; }
	/** ViewLoc is needed for cylindrical props, whose measured face turns toward the viewer. */
	void FaceCorners(FVector OutCorners[4], const FVector* ViewLoc = nullptr) const;
	FVector FacePoint(float U, float V, const FVector* ViewLoc = nullptr) const; // U,V in [-0.5, 0.5]
	FVector FaceNormal(const FVector* ViewLoc = nullptr) const;
	bool IsExternalAudio() const { return IsPlayingAd() && CurrentAd.IsExternal(); }
	UMediaSoundComponent* GetSoundOut() const;
	float GetAttenuationRadiusCm() const;

	/** Served ads for this slot (play queue for TV/radio; first entry for swappable textures). */
	void ReceiveAds(const TArray<FAdsServedAd>& Ads);
	void ForceCreative(const FAdsServedAd& Ad);
	/** Ends any open exposures and the current ad play. Reason is an end_reason value. */
	void CloseAll(const TCHAR* Reason, int64 NowMs);

	FAdsVisualExposure Visual;
	FAdsAudioExposure Audio;
	float LastUnoccludedPct = 0.f;
	int32 TraceGeneration = 0;
	int32 TracesPending = 0;
	int32 TracesVisible = 0;
	FAdVisSample LastSample;
	double NextAutoBreakTime = 0;

private:
	void PrepareMedia();
	void PlayNext();
	void EndAdPlay(const TCHAR* EndReason, int64 NowMs);
	void ShowTexture(UTexture* Tex);
	void RestoreOriginalTexture();
	void LoadSwappableTexture(const FAdsServedAd& Ad);
	UAdsSubsystem* Subsystem() const;
	UMeshComponent* GetTargetMesh() const;

	UFUNCTION() void HandleMediaOpened(FString OpenedUrl);
	UFUNCTION() void HandleMediaOpenFailed(FString FailedUrl);
	UFUNCTION() void HandleEndReached();

	FString AdObjectId;
	bool bPowered = true;
	bool bCreativeShown = false;
	bool bInBreak = false;
	int32 BreakRemaining = 0;

	TArray<FAdsServedAd> Queue;     // verified, ready to play
	int32 QueueIndex = 0;
	FAdsServedAd CurrentAd;
	FString CurrentPlayId;
	int64 CurrentPlayStartMs = 0;

	UPROPERTY(Transient) TObjectPtr<UMediaPlayer> MediaPlayer;
	UPROPERTY(Transient) TObjectPtr<UMediaTexture> MediaTexture;
	UPROPERTY(Transient) TObjectPtr<UMaterialInstanceDynamic> Mid;
	UPROPERTY(Transient) TObjectPtr<UTexture> OriginalTexture;
	UPROPERTY(Transient) TObjectPtr<UTexture> RuntimeTexture;
};
