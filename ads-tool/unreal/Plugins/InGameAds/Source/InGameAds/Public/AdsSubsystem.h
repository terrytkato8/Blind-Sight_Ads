#pragma once

#include "CoreMinimal.h"
#include "Subsystems/GameInstanceSubsystem.h"
#include "Containers/Ticker.h"
#include "Dom/JsonObject.h"
#include "AdsTypes.h"
#include "AdsSubsystem.generated.h"

class UAdPlacementComponent;
class FAdsEventQueue;
class FAdsHttpClient;
class FAdsCreativeCache;
class APlayerController;

/** A baked-in placement was switched on or off by its run schedule (start and end dates in the ads console). */
DECLARE_DYNAMIC_MULTICAST_DELEGATE_TwoParams(FAdsPlacementShownChanged, FName, PlacementId, bool, bShown);

/**
 * Owns the ad session for the whole game instance (survives level loads): remote config,
 * placement registry, the 100 ms sampling pass, exposure state machines, the event queue
 * and the uploader. Ticks on FTSTicker, not actor tick, so it runs while the game is paused.
 */
UCLASS()
class INGAMEADS_API UAdsSubsystem : public UGameInstanceSubsystem
{
	GENERATED_BODY()

public:
	virtual bool ShouldCreateSubsystem(UObject* Outer) const override;
	virtual void Initialize(FSubsystemCollectionBase& Collection) override;
	virtual void Deinitialize() override;

	// ── Game-facing API ──

	/** Call from the game's own interaction code (use, inspect, pick up...). The open exposure is attached automatically. */
	UFUNCTION(BlueprintCallable, Category = "Ads")
	void RecordInteraction(UAdPlacementComponent* Placement, EAdInteraction Type, float DurationSeconds = 0.f);

	/** Full-screen UI that hides the world (pause menu, map, inventory) must set this. */
	UFUNCTION(BlueprintCallable, Category = "Ads")
	void SetSceneObscured(bool bObscured);

	/** From the game's consent flow. Until called, the plugin measures but queues nothing. */
	UFUNCTION(BlueprintCallable, Category = "Ads")
	void SetConsent(bool bAnalytics, bool bAdTracking);

	/** Whether the player agreed to share age, gender and country (a separate, optional choice in the consent flow). */
	UFUNCTION(BlueprintCallable, Category = "Ads")
	void SetDemographicsConsent(bool bShare);

	/**
	 * The local player's profile (age band, country, streaming accounts, friends count). Call after sign-in and when it
	 * changes (went live, linked an account). Also applies age gates on the device: a placement whose advertiser needs
	 * an age the player does not have is switched off through OnPlacementShownChanged. An Under13 profile makes the
	 * session anonymous: player ids are dropped and never sent again this session.
	 */
	UFUNCTION(BlueprintCallable, Category = "Ads")
	void SetPlayerProfile(const FAdsPlayerProfile& Profile);

	/** Friends in the local player's party (platform account ids; only salted hashes are sent). Call when the party changes. */
	UFUNCTION(BlueprintCallable, Category = "Ads")
	void SetPartyFriends(const TArray<FString>& FriendPlatformAccountIds);

	/** "Delete my data" in the game's privacy menu: asks the backend to erase everything stored under this player. */
	UFUNCTION(BlueprintCallable, Category = "Ads")
	void RequestDataErasure();

	/** Platform account id; only a salted SHA-256 is kept. */
	UFUNCTION(BlueprintCallable, Category = "Ads")
	void SetPlayerAccountId(const FString& PlatformAccountId);

	/** The game's own effective volume for ad audio (master x SFX), 0..1. */
	UFUNCTION(BlueprintCallable, Category = "Ads")
	void SetGameVolume(float Volume01);

	/** Combat music or dialogue is playing over the ads. */
	UFUNCTION(BlueprintCallable, Category = "Ads")
	void SetCompetingAudio(bool bCompeting);

	/** Uploads the queue now (also bound to the ads.Flush console command). */
	UFUNCTION(BlueprintCallable, Category = "Ads")
	void Flush();

	UFUNCTION(BlueprintPure, Category = "Ads")
	bool AreAdsEnabled() const;

	/**
	 * Whether a placement's object should be in the game right now, from its run schedule in the ads console.
	 * True for swappable placements, for placements no schedule names, and before the first config arrives
	 * (so a baked-in ad never pops out because the network is slow). Evaluated against the schedule's own
	 * start and end times, so the switch happens on time even between config fetches.
	 */
	UFUNCTION(BlueprintPure, Category = "Ads")
	bool IsPlacementShown(FName PlacementId) const;

	/** False when the placement has an age gate the local player does not pass (unknown age fails). */
	UFUNCTION(BlueprintPure, Category = "Ads")
	bool PassesAgeGate(FName PlacementId) const;

	/** Fires when a placement starts or stops being shown. Actors that carry a baked-in ad hide or show themselves on it. */
	UPROPERTY(BlueprintAssignable, Category = "Ads")
	FAdsPlacementShownChanged OnPlacementShownChanged;

	/**
	 * Games that limit what the player can see (Blind Sight's Hunter) return the share of an ad the player
	 * can actually perceive, 0..1. It multiplies the unoccluded share of every sample. Unset = 1.
	 */
	TFunction<float(const UAdPlacementComponent&, const FAdVisSample&)> VisibilityModifier;

	// ── Used by UAdPlacementComponent ──
	void RegisterPlacement(UAdPlacementComponent* C);
	void UnregisterPlacement(UAdPlacementComponent* C, const TCHAR* EndReason);
	void EmitFor(const UAdPlacementComponent* C, const TCHAR* EventType, int64 TimeMs, TSharedRef<FJsonObject> Data);
	bool CanPerceive(const UAdPlacementComponent* C) const;
	FAdsHttpClient& Http() const { return *HttpClient; }
	FAdsCreativeCache& Cache() const { return *CreativeCache; }
	const FAdsRemoteConfig& Config() const { return Remote; }
	float GetRequestTimeout() const;
	int64 NextAdObjectSerial() { return ++AdObjectSerial; }

	// Debug helpers
	void DumpQueue() const;
	void ForceCreative(FName PlacementId, const FString& CreativeId);
	int32 NumRegistered() const { return Placements.Num(); }

private:
	/** Compares IsPlacementShown with the last broadcast state and fires OnPlacementShownChanged for changes. */
	void CheckShownChanges();
	TMap<FString, bool> LastShown;
	double ShownCheckAccum = 0;

	bool Tick(float DeltaTime);
	void SampleAll(float DtSeconds);
	void SampleAudio(UAdPlacementComponent* C, const APlayerController& PC, int32 DtMs, int64 Now, bool bTimeCounts);
	void IssueOcclusionTraces(UAdPlacementComponent* C, const FVector& CamLoc);
	void RequestAdsForPendingSlots();
	void FetchConfig();
	void ApplyConfigJson(const TSharedPtr<FJsonObject>& Json);
	void FlushQueue(bool bForce);
	void SendHeartbeat();
	void StartSession();
	void EndSession(const TCHAR* Reason);
	void OnWorldCleanup(UWorld* World, bool bSessionEnded, bool bCleanupResources);
	/** Map loads are sent as level_started, so player journeys can be drawn through maps with and without ads. */
	void OnPreLoadMap(const FString& MapName);
	void OnPostLoadMap(UWorld* World);
	FDelegateHandle PreLoadMapHandle, PostLoadMapHandle;
	FString LastLevelId;
	FString LevelOverride;
	double MapLoadStartSeconds = 0;
	void OnAppDeactivate();
	void OnAppReactivate();
	APlayerController* LocalPC() const;
	bool TimeCounts() const;
	void DrawDebug(UAdPlacementComponent* C) const;

	TArray<TWeakObjectPtr<UAdPlacementComponent>> Placements;
	TArray<TWeakObjectPtr<UAdPlacementComponent>> PendingSlots;
	TMap<FString, int64> LastInteractionMs; // dedupe key: ad_object_id|type

	FTSTicker::FDelegateHandle TickHandle;
	FDelegateHandle WorldCleanupHandle, DeactivateHandle, ReactivateHandle;

	TUniquePtr<FAdsEventQueue> Queue;
	TUniquePtr<FAdsHttpClient> HttpClient;
	TUniquePtr<FAdsCreativeCache> CreativeCache;
	FAdsRemoteConfig Remote;
	FString ConfigETag;

	FString SessionId;
	FString PlayerId;
	FString PlatformAccountId;
	int64 Seq = 0;
	int64 AdObjectSerial = 0;
	bool bConsentKnown = false;
	bool bConsentAnalytics = false;
	bool bConsentAdTracking = false;
	bool bConsentDemographics = false;
	/** An under-13 profile was set: no player id leaves the device for the rest of the session. */
	bool bChildSession = false;
	bool bHasProfile = false;
	FAdsPlayerProfile Profile;
	void EmitProfile();
	/** Player id to attach, or empty: needs ad tracking consent and not a child session. */
	FString AttachablePlayerId() const { return bConsentAdTracking && !bChildSession ? PlayerId : FString(); }
	TSharedRef<FJsonObject> ConsentJson() const;
	bool bSceneObscured = false;
	bool bAppActive = true;
	bool bCompetingAudio = false;
	bool bDebugSession = false;
	bool bUploadBlocked = false;
	bool bUploadInFlight = false;
	float GameVolume = 1.f;
	int32 MaxBatchEvents = 200;

	double SampleAccum = 0, UploadAccum = 0, HeartbeatAccum = 0, PersistAccum = 0, ConfigAccum = 0;
	double BackgroundSince = 0;
	double UploadBackoffUntil = 0;
	double UploadBackoffSeconds = 2;
	int64 LastSampleMs = 0;
	double PluginSecondsSinceHeartbeat = 0;
	int32 PassesSinceHeartbeat = 0;
	double FpsSum = 0;
	int32 FpsFrames = 0;
};
