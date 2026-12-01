#include "AdsSubsystem.h"
#include "AdPlacementComponent.h"
#include "AdsCreativeCache.h"
#include "AdsCrypto.h"
#include "AdsEventQueue.h"
#include "AdsHttp.h"
#include "AdsMeasure.h"
#include "AdsSettings.h"

#include "Engine/Engine.h"
#include "Engine/GameInstance.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "GameFramework/Pawn.h"
#include "GeneralProjectSettings.h"
#include "Kismet/GameplayStatics.h"
#include "DrawDebugHelpers.h"
#include "Misc/App.h"
#include "Misc/CoreDelegates.h"
#include "UObject/UObjectGlobals.h"
#include "Misc/Paths.h"
#include "HAL/IConsoleManager.h"
#include "GenericPlatform/GenericPlatformHttp.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"
#include "Policies/CondensedJsonPrintPolicy.h"

DECLARE_CYCLE_STAT(TEXT("Ads sampling pass"), STAT_AdsSamplePass, STATGROUP_Ads);
DECLARE_DWORD_COUNTER_STAT(TEXT("Ads queued events"), STAT_AdsQueued, STATGROUP_Ads);

// Defined in InGameAdsModule.cpp
extern TAutoConsoleVariable<int32> CVarAdsDebug;
extern TAutoConsoleVariable<int32> CVarAdsDebugAudio;

namespace
{
	constexpr double HeartbeatSeconds = 60.0;
	constexpr double PersistSeconds = 5.0;
	constexpr double ConfigRefreshSeconds = 300.0;
	constexpr double NewSessionAfterBackgroundSeconds = 30.0 * 60.0;
	constexpr double MaxBackoffSeconds = 300.0;

	/** JSON numbers for ms timestamps: written as integer literals, never in exponent form. */
	void SetInt64(const TSharedRef<FJsonObject>& O, const FString& Name, int64 V)
	{
		O->SetField(Name, MakeShared<FJsonValueNumberString>(FString::Printf(TEXT("%lld"), V)));
	}

	FString ToJson(const TSharedRef<FJsonObject>& O)
	{
		FString Out;
		TSharedRef<TJsonWriter<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>> W = TJsonWriterFactory<TCHAR, TCondensedJsonPrintPolicy<TCHAR>>::Create(&Out);
		FJsonSerializer::Serialize(O, W);
		return Out;
	}

	FString LevelIdOf(const UWorld* World)
	{
		if (!World) return FString();
		FString Map = World->GetMapName();
		Map = UWorld::RemovePIEPrefix(Map);
		return Map;
	}

	EAdFormat FormatFromWire(const FString& S)
	{
		return S == TEXT("tv") ? EAdFormat::TV : S == TEXT("radio") ? EAdFormat::Radio : EAdFormat::Placement;
	}

	double GetNum(const TSharedPtr<FJsonObject>& O, const TCHAR* Field, double Default)
	{
		double V;
		return O.IsValid() && O->TryGetNumberField(Field, V) ? V : Default;
	}

	int64 GetInt64(const TSharedPtr<FJsonObject>& O, const TCHAR* Field)
	{
		// Large integers may arrive as doubles; ms timestamps fit exactly.
		double V;
		return O.IsValid() && O->TryGetNumberField(Field, V) ? int64(V) : 0;
	}
}

// ─────────────────────────────── Lifecycle ───────────────────────────────

bool UAdsSubsystem::ShouldCreateSubsystem(UObject* Outer) const
{
	if (IsRunningDedicatedServer() || IsRunningCommandlet()) return false; // measurement is client-side only
#if WITH_EDITOR
	const UGameInstance* GI = Cast<UGameInstance>(Outer);
	const FWorldContext* Ctx = GI ? GI->GetWorldContext() : nullptr;
	if (Ctx && Ctx->WorldType == EWorldType::PIE && !GetDefault<UAdsSettings>()->bEnableInEditor) return false;
#endif
	return true;
}

void UAdsSubsystem::Initialize(FSubsystemCollectionBase& Collection)
{
	Super::Initialize(Collection);
	const UAdsSettings* S = GetDefault<UAdsSettings>();

	const FString Root = FPaths::ProjectSavedDir() / TEXT("Ads");
	Queue = MakeUnique<FAdsEventQueue>(Root / TEXT("queue"), int64(S->MaxQueueMB) * 1024 * 1024, S->MaxQueueAgeHours);
	HttpClient = MakeUnique<FAdsHttpClient>(S->ApiBaseUrl, S->BuildKey, S->SigningSecret);
	CreativeCache = MakeUnique<FAdsCreativeCache>(Root / TEXT("Cache"), int64(S->MaxCreativeCacheMB) * 1024 * 1024);
	CreativeCache->Evict();

	Remote.UploadIntervalSeconds = S->UploadIntervalSeconds;
	Remote.MaxQueueMB = S->MaxQueueMB;
	Remote.SampleTickMs = FMath::RoundToInt(S->SampleIntervalSeconds * 1000.f);
	MaxBatchEvents = Remote.MaxBatchEvents;

	if (S->BuildKey.IsEmpty() || S->SigningSecret.IsEmpty() || S->BuildId.IsEmpty())
	{
		UE_LOG(LogInGameAds, Warning, TEXT("Ads: BuildId, BuildKey or SigningSecret is not set. Events are queued locally but uploads will be refused."));
	}

	Queue->LoadPrevious();
	StartSession();
	FetchConfig();

	WorldCleanupHandle = FWorldDelegates::OnWorldCleanup.AddUObject(this, &UAdsSubsystem::OnWorldCleanup);
	PreLoadMapHandle = FCoreUObjectDelegates::PreLoadMap.AddUObject(this, &UAdsSubsystem::OnPreLoadMap);
	PostLoadMapHandle = FCoreUObjectDelegates::PostLoadMapWithWorld.AddUObject(this, &UAdsSubsystem::OnPostLoadMap);
	DeactivateHandle = FCoreDelegates::ApplicationWillDeactivateDelegate.AddUObject(this, &UAdsSubsystem::OnAppDeactivate);
	ReactivateHandle = FCoreDelegates::ApplicationHasReactivatedDelegate.AddUObject(this, &UAdsSubsystem::OnAppReactivate);
	TickHandle = FTSTicker::GetCoreTicker().AddTicker(FTickerDelegate::CreateUObject(this, &UAdsSubsystem::Tick), 0.f);

	UE_LOG(LogInGameAds, Log, TEXT("Ads: subsystem up, game=%s build=%s api=%s, %d events carried over"), *S->GameId, *S->BuildId, *S->ApiBaseUrl, Queue->Num());
}

void UAdsSubsystem::Deinitialize()
{
	FTSTicker::GetCoreTicker().RemoveTicker(TickHandle);
	FWorldDelegates::OnWorldCleanup.Remove(WorldCleanupHandle);
	FCoreUObjectDelegates::PreLoadMap.Remove(PreLoadMapHandle);
	FCoreUObjectDelegates::PostLoadMapWithWorld.Remove(PostLoadMapHandle);
	FCoreDelegates::ApplicationWillDeactivateDelegate.Remove(DeactivateHandle);
	FCoreDelegates::ApplicationHasReactivatedDelegate.Remove(ReactivateHandle);

	EndSession(TEXT("session_end"));
	// Best effort: the request may not finish before exit. Anything not acknowledged stays in the journal for next launch.
	FlushQueue(true);
	Queue->Persist();
	Super::Deinitialize();
}

void UAdsSubsystem::StartSession()
{
	const int64 Now = AdsNowMs();
	SessionId = AdsCrypto::UuidV7(Now);
	Seq = 0;
	bDebugSession = FMath::FRand() * 100.f < Remote.DebugRawSamplesPct;
	HeartbeatAccum = 0;
	PluginSecondsSinceHeartbeat = 0;
	PassesSinceHeartbeat = 0;
	FpsSum = 0;
	FpsFrames = 0;
	LastInteractionMs.Reset();
	// Every registered object belongs to the new session too.
	for (const TWeakObjectPtr<UAdPlacementComponent>& W : Placements)
	{
		if (UAdPlacementComponent* C = W.Get())
		{
			TSharedRef<FJsonObject> D = MakeShared<FJsonObject>();
			D->SetStringField(TEXT("surface_type"), AdsNames::Surface(C->SurfaceType));
			D->SetBoolField(TEXT("is_dynamic"), C->bSwappable);
			EmitFor(C, TEXT("ad_object_spawned"), Now, D);
		}
	}
}

void UAdsSubsystem::EndSession(const TCHAR* Reason)
{
	const int64 Now = AdsNowMs();
	for (const TWeakObjectPtr<UAdPlacementComponent>& W : Placements)
	{
		if (UAdPlacementComponent* C = W.Get()) C->CloseAll(Reason, Now);
	}
	SendHeartbeat();
}

void UAdsSubsystem::OnPreLoadMap(const FString&)
{
	MapLoadStartSeconds = FPlatformTime::Seconds();
}

void UAdsSubsystem::OnPostLoadMap(UWorld* World)
{
	if (!World || !World->IsGameWorld() || World->GetGameInstance() != GetGameInstance()) return;
	const FString Level = LevelIdOf(World);
	TSharedRef<FJsonObject> D = MakeShared<FJsonObject>();
	if (!LastLevelId.IsEmpty()) D->SetStringField(TEXT("from_level_id"), LastLevelId);
	if (MapLoadStartSeconds > 0) D->SetNumberField(TEXT("load_ms"), FMath::RoundToInt((FPlatformTime::Seconds() - MapLoadStartSeconds) * 1000.0));
	D->SetStringField(TEXT("reason"), LastLevelId.IsEmpty() ? TEXT("continue") : LastLevelId == Level ? TEXT("retry") : TEXT("travel"));
	LevelOverride = Level;
	EmitFor(nullptr, TEXT("level_started"), AdsNowMs(), D);
	LevelOverride.Reset();
	LastLevelId = Level;
	MapLoadStartSeconds = 0;
}

void UAdsSubsystem::OnWorldCleanup(UWorld* World, bool, bool)
{
	const int64 Now = AdsNowMs();
	for (int32 i = Placements.Num() - 1; i >= 0; --i)
	{
		UAdPlacementComponent* C = Placements[i].Get();
		if (!C) { Placements.RemoveAt(i); continue; }
		if (C->GetWorld() == World)
		{
			C->CloseAll(TEXT("level_end"), Now);
			Placements.RemoveAt(i);
		}
	}
	PendingSlots.RemoveAll([World](const TWeakObjectPtr<UAdPlacementComponent>& W) { return !W.IsValid() || W->GetWorld() == World; });
	Queue->Persist();
}

void UAdsSubsystem::OnAppDeactivate()
{
	bAppActive = false;
	BackgroundSince = FPlatformTime::Seconds();
	SendHeartbeat();
	Queue->Persist();
	FlushQueue(true);
}

void UAdsSubsystem::OnAppReactivate()
{
	bAppActive = true;
	if (BackgroundSince > 0 && FPlatformTime::Seconds() - BackgroundSince > NewSessionAfterBackgroundSeconds)
	{
		EndSession(TEXT("session_end"));
		StartSession();
	}
	BackgroundSince = 0;
}

// ─────────────────────────────── Game-facing API ───────────────────────────────

void UAdsSubsystem::SetSceneObscured(bool bObscured) { bSceneObscured = bObscured; }
void UAdsSubsystem::SetGameVolume(float Volume01) { GameVolume = FMath::Clamp(Volume01, 0.f, 1.f); }
void UAdsSubsystem::SetCompetingAudio(bool bCompeting) { bCompetingAudio = bCompeting; }
void UAdsSubsystem::Flush() { FlushQueue(true); }
bool UAdsSubsystem::AreAdsEnabled() const { return Remote.bAdsEnabled; }
float UAdsSubsystem::GetRequestTimeout() const { return GetDefault<UAdsSettings>()->AdRequestTimeoutSeconds; }

void UAdsSubsystem::SetPlayerAccountId(const FString& InId)
{
	PlatformAccountId = InId;
	PlayerId = Remote.PlayerIdSalt.IsEmpty() || InId.IsEmpty() ? FString() : AdsCrypto::HashPlayerId(Remote.PlayerIdSalt, InId);
}

void UAdsSubsystem::SetConsent(bool bAnalytics, bool bAdTracking)
{
	const bool bWithdrewTracking = bConsentKnown && bConsentAdTracking && !bAdTracking;
	bConsentKnown = true;
	bConsentAnalytics = bAnalytics;
	bConsentAdTracking = bAdTracking;
	if (bWithdrewTracking || !bAdTracking) Queue->StripPlayerIds();

	TSharedRef<FJsonObject> Body = MakeShared<FJsonObject>();
	Body->SetStringField(TEXT("session_id"), SessionId);
	Body->SetObjectField(TEXT("consent"), ConsentJson());
	HttpClient->PostJson(TEXT("/v1/consent"), ToJson(Body), 10.f, [](const FAdsHttpResult& R)
	{
		if (R.Status != 204 && R.Status != 200) UE_LOG(LogInGameAds, Warning, TEXT("Ads: consent update returned %d"), R.Status);
	});
}

TSharedRef<FJsonObject> UAdsSubsystem::ConsentJson() const
{
	TSharedRef<FJsonObject> C = MakeShared<FJsonObject>();
	C->SetBoolField(TEXT("analytics"), bConsentAnalytics);
	C->SetBoolField(TEXT("ad_tracking"), bConsentAdTracking);
	C->SetBoolField(TEXT("demographics"), bConsentDemographics);
	return C;
}

void UAdsSubsystem::SetDemographicsConsent(bool bShare)
{
	const bool bWithdrew = bConsentDemographics && !bShare;
	bConsentDemographics = bShare;
	if (bWithdrew)
	{
		// Clear what the backend stored; the next profile event is sent without demographics.
		TSharedRef<FJsonObject> Body = MakeShared<FJsonObject>();
		Body->SetStringField(TEXT("session_id"), SessionId);
		if (!PlayerId.IsEmpty()) Body->SetStringField(TEXT("player_id"), PlayerId);
		Body->SetObjectField(TEXT("consent"), ConsentJson());
		HttpClient->PostJson(TEXT("/v1/consent"), ToJson(Body), 10.f, [](const FAdsHttpResult&) {});
	}
	if (bHasProfile) EmitProfile();
}

void UAdsSubsystem::SetPlayerProfile(const FAdsPlayerProfile& InProfile)
{
	Profile = InProfile;
	bHasProfile = true;
	if (Profile.AgeBand == EAdsAgeBand::Under13 && !bChildSession)
	{
		// COPPA: nothing that identifies a child leaves the device. Drop queued ids and keep only anonymous counts.
		bChildSession = true;
		Queue->StripPlayerIds();
	}
	EmitProfile();
	CheckShownChanges(); // age gates may switch placements off (or on)
}

void UAdsSubsystem::EmitProfile()
{
	TSharedRef<FJsonObject> D = MakeShared<FJsonObject>();
	D->SetStringField(TEXT("age_band"), AdsNames::AgeBand(Profile.AgeBand));
	if (bChildSession) { EmitFor(nullptr, TEXT("player_profile"), AdsNowMs(), D); return; } // tells the backend to anonymise the session
	if (Profile.AgeBand != EAdsAgeBand::Unknown) D->SetStringField(TEXT("age_source"), Profile.bAgeFromPlatform ? TEXT("platform") : TEXT("self_declared"));
	else D->SetStringField(TEXT("age_source"), TEXT("none"));
	if (!Profile.Gender.IsEmpty()) D->SetStringField(TEXT("gender"), Profile.Gender);
	if (Profile.Country.Len() == 2) D->SetStringField(TEXT("country"), Profile.Country.ToUpper());
	if (!Profile.Subdivision.IsEmpty()) D->SetStringField(TEXT("subdivision"), Profile.Subdivision.Left(8));
	if (!Profile.Language.IsEmpty()) D->SetStringField(TEXT("language"), Profile.Language.Left(16));
	if (!Profile.AccountPlatform.IsEmpty()) D->SetStringField(TEXT("account_platform"), Profile.AccountPlatform);
	if (Profile.AccountCreated.GetTicks() > 0) SetInt64(D, TEXT("account_created_ts"), (Profile.AccountCreated - FDateTime(1970, 1, 1)).GetTicks() / ETimespan::TicksPerMillisecond);
	TArray<TSharedPtr<FJsonValue>> Linked;
	for (const FString& L : Profile.LinkedStreaming) Linked.Add(MakeShared<FJsonValueString>(L.ToLower()));
	D->SetArrayField(TEXT("linked_streaming"), Linked);
	D->SetBoolField(TEXT("is_streaming"), Profile.bIsStreaming);
	if (Profile.bIsStreaming && !Profile.StreamingPlatform.IsEmpty()) D->SetStringField(TEXT("streaming_platform"), Profile.StreamingPlatform.ToLower());
	if (Profile.FriendsCount >= 0) D->SetNumberField(TEXT("friends_count"), Profile.FriendsCount);
	// The backend drops age, gender and location unless consent.demographics is true; the plugin sends the flag with every event.
	EmitFor(nullptr, TEXT("player_profile"), AdsNowMs(), D);
}

void UAdsSubsystem::SetPartyFriends(const TArray<FString>& FriendIds)
{
	if (bChildSession || Remote.PlayerIdSalt.IsEmpty() || FriendIds.Num() == 0) return;
	TSharedRef<FJsonObject> D = MakeShared<FJsonObject>();
	TArray<TSharedPtr<FJsonValue>> Hashed;
	for (const FString& F : FriendIds)
	{
		if (Hashed.Num() >= 16) break;
		if (!F.IsEmpty()) Hashed.Add(MakeShared<FJsonValueString>(AdsCrypto::HashPlayerId(Remote.PlayerIdSalt, F)));
	}
	D->SetNumberField(TEXT("party_size"), Hashed.Num() + 1);
	D->SetArrayField(TEXT("friend_ids"), Hashed);
	EmitFor(nullptr, TEXT("party_changed"), AdsNowMs(), D);
}

void UAdsSubsystem::RequestDataErasure()
{
	if (PlayerId.IsEmpty()) return;
	Queue->StripPlayerIds();
	TSharedRef<FJsonObject> Body = MakeShared<FJsonObject>();
	Body->SetStringField(TEXT("player_id"), PlayerId);
	HttpClient->PostJson(TEXT("/v1/privacy/erase"), ToJson(Body), 10.f, [](const FAdsHttpResult& R)
	{
		UE_LOG(LogInGameAds, Log, TEXT("Ads: data erasure request returned %d"), R.Status);
	});
}

bool UAdsSubsystem::PassesAgeGate(FName PlacementId) const
{
	const FAdsPlacementRemote* R = Remote.Placements.Find(PlacementId.ToString());
	if (!R) return true;
	const int32 MinAge = R->MinAgeFor(Profile.Country.ToUpper());
	return MinAge <= 0 || AdsNames::AgeBandMin(Profile.AgeBand) >= MinAge;
}

void UAdsSubsystem::RecordInteraction(UAdPlacementComponent* C, EAdInteraction Type, float DurationSeconds)
{
	if (!C || C->GetAdObjectId().IsEmpty()) return;
	const int64 Now = AdsNowMs();
	const FString Key = C->GetAdObjectId() + TEXT("|") + AdsNames::Interaction(Type);
	if (const int64* Last = LastInteractionMs.Find(Key))
	{
		if (Now - *Last < Remote.InteractionDedupMs) return; // same object and type within the dedupe window
	}
	LastInteractionMs.Add(Key, Now);

	TSharedRef<FJsonObject> D = MakeShared<FJsonObject>();
	D->SetStringField(TEXT("interaction_type"), AdsNames::Interaction(Type));
	if (C->Visual.IsOpen()) D->SetStringField(TEXT("exposure_id"), C->Visual.GetExposureId());
	else if (C->Audio.IsOpen()) D->SetStringField(TEXT("exposure_id"), C->Audio.GetExposureId());
	if (!C->GetCurrentPlayId().IsEmpty()) D->SetStringField(TEXT("ad_play_id"), C->GetCurrentPlayId());
	if (DurationSeconds > 0.f) D->SetNumberField(TEXT("duration_ms"), FMath::RoundToInt(DurationSeconds * 1000.f));
	EmitFor(C, TEXT("ad_interaction"), Now, D);
}

// ─────────────────────────────── Registry ───────────────────────────────

void UAdsSubsystem::RegisterPlacement(UAdPlacementComponent* C)
{
	if (!C) return;
	Placements.AddUnique(C);
	TSharedRef<FJsonObject> D = MakeShared<FJsonObject>();
	const FVector P = C->GetComponentLocation() / 100.0;
	TArray<TSharedPtr<FJsonValue>> Pos{ MakeShared<FJsonValueNumber>(P.X), MakeShared<FJsonValueNumber>(P.Y), MakeShared<FJsonValueNumber>(P.Z) };
	TArray<TSharedPtr<FJsonValue>> Size{ MakeShared<FJsonValueNumber>(C->SurfaceSizeCm.X / 100.0), MakeShared<FJsonValueNumber>(C->SurfaceSizeCm.Y / 100.0) };
	D->SetArrayField(TEXT("world_position"), Pos);
	D->SetArrayField(TEXT("world_size_m"), Size);
	D->SetStringField(TEXT("surface_type"), AdsNames::Surface(C->SurfaceType));
	D->SetBoolField(TEXT("is_dynamic"), C->bSwappable);
	EmitFor(C, TEXT("ad_object_spawned"), AdsNowMs(), D);

	if (C->bSwappable) PendingSlots.AddUnique(C);
	if (C->IsMedia() && C->AutoBreakIntervalSeconds > 0.f)
	{
		C->NextAutoBreakTime = FPlatformTime::Seconds() + FMath::FRandRange(5.0, double(C->AutoBreakIntervalSeconds));
	}
}

void UAdsSubsystem::UnregisterPlacement(UAdPlacementComponent* C, const TCHAR* EndReason)
{
	if (!C) return;
	C->CloseAll(EndReason, AdsNowMs());
	Placements.Remove(C);
	PendingSlots.Remove(C);
}

bool UAdsSubsystem::CanPerceive(const UAdPlacementComponent* C) const
{
	if (!C) return false;
	if (C->LastSample.PassesMinGate(Remote.Viewability)) return true;
	const APlayerController* PC = LocalPC();
	if (!PC) return false;
	FVector L, F, R;
	PC->GetAudioListenerPosition(L, F, R);
	const float Radius = C->GetSoundOut() ? C->GetAttenuationRadiusCm() : C->ExternalAudioRadiusCm;
	return FVector::Dist(L, C->GetComponentLocation()) <= Radius;
}

// ─────────────────────────────── Events ───────────────────────────────

void UAdsSubsystem::EmitFor(const UAdPlacementComponent* C, const TCHAR* EventType, int64 TimeMs, TSharedRef<FJsonObject> Data)
{
	// Until the game reports consent we measure but keep nothing; without analytics consent nothing is queued at all.
	if (!bConsentKnown || !bConsentAnalytics || !Remote.bEventsEnabled) return;

	const UAdsSettings* S = GetDefault<UAdsSettings>();
	TSharedRef<FJsonObject> E = MakeShared<FJsonObject>();
	E->SetStringField(TEXT("event_id"), AdsCrypto::UuidV7(TimeMs));
	E->SetStringField(TEXT("event_type"), EventType);
	E->SetNumberField(TEXT("schema_version"), 1);
	SetInt64(E, TEXT("client_ts"), TimeMs);
	E->SetStringField(TEXT("session_id"), SessionId);
	if (!AttachablePlayerId().IsEmpty()) E->SetStringField(TEXT("player_id"), AttachablePlayerId());
	E->SetStringField(TEXT("game_id"), S->GameId);
	const FString Version = GetDefault<UGeneralProjectSettings>()->ProjectVersion;
	E->SetStringField(TEXT("game_version"), Version.IsEmpty() ? TEXT("0.0.0") : Version);
	E->SetStringField(TEXT("build_id"), S->BuildId);
	E->SetStringField(TEXT("platform"), S->Platform);
	SetInt64(E, TEXT("seq"), Seq++);
	E->SetObjectField(TEXT("consent"), ConsentJson());

	if (C)
	{
		E->SetStringField(TEXT("level_id"), LevelIdOf(C->GetWorld()));
		E->SetStringField(TEXT("placement_id"), C->PlacementId.ToString());
		E->SetStringField(TEXT("ad_object_id"), C->GetAdObjectId());
		E->SetStringField(TEXT("ad_format"), AdsNames::Format(C->Format));
		const FString Creative = C->GetCreativeId();
		const FString Campaign = C->GetCampaignId();
		if (!Creative.IsEmpty()) E->SetStringField(TEXT("creative_id"), Creative);
		if (!Campaign.IsEmpty()) E->SetStringField(TEXT("campaign_id"), Campaign);
	}
	else if (!LevelOverride.IsEmpty())
	{
		E->SetStringField(TEXT("level_id"), LevelOverride);
	}
	else if (const APlayerController* PC = LocalPC())
	{
		E->SetStringField(TEXT("level_id"), LevelIdOf(PC->GetWorld()));
	}
	E->SetObjectField(TEXT("data"), Data);

	Queue->Add(ToJson(E), TimeMs);
	SET_DWORD_STAT(STAT_AdsQueued, Queue->Num());
	if (Queue->Num() >= MaxBatchEvents) FlushQueue(false);
}

void UAdsSubsystem::SendHeartbeat()
{
	TSharedRef<FJsonObject> D = MakeShared<FJsonObject>();
	const UWorld* World = LocalPC() ? LocalPC()->GetWorld() : nullptr;
	D->SetBoolField(TEXT("is_foreground"), bAppActive);
	D->SetBoolField(TEXT("is_paused"), World ? UGameplayStatics::IsGamePaused(World) : false);
	if (FpsFrames > 0) D->SetNumberField(TEXT("fps_avg"), FMath::RoundToDouble(FpsSum / FpsFrames * 10.0) / 10.0);
	if (PassesSinceHeartbeat > 0) D->SetNumberField(TEXT("plugin_ms_avg"), FMath::RoundToDouble(PluginSecondsSinceHeartbeat * 1000.0 / PassesSinceHeartbeat * 1000.0) / 1000.0);
	EmitFor(nullptr, TEXT("session_heartbeat"), AdsNowMs(), D);
	PluginSecondsSinceHeartbeat = 0;
	PassesSinceHeartbeat = 0;
	FpsSum = 0;
	FpsFrames = 0;
}

// ─────────────────────────────── Tick ───────────────────────────────

APlayerController* UAdsSubsystem::LocalPC() const
{
	const UGameInstance* GI = GetGameInstance();
	return GI ? GI->GetFirstLocalPlayerController() : nullptr;
}

bool UAdsSubsystem::TimeCounts() const
{
	if (!bAppActive || bSceneObscured) return false;
	const APlayerController* PC = LocalPC();
	return PC && PC->GetWorld() && !UGameplayStatics::IsGamePaused(PC->GetWorld());
}

bool UAdsSubsystem::Tick(float DeltaTime)
{
	if (DeltaTime > 0.f) { FpsSum += 1.0 / DeltaTime; ++FpsFrames; }

	SampleAccum += DeltaTime;
	const double SampleInterval = FMath::Max(0.05, Remote.SampleTickMs / 1000.0);
	if (SampleAccum >= SampleInterval)
	{
		const double Start = FPlatformTime::Seconds();
		SampleAll(float(SampleAccum));
		SampleAccum = 0;
		PluginSecondsSinceHeartbeat += FPlatformTime::Seconds() - Start;
		++PassesSinceHeartbeat;
	}

	HeartbeatAccum += DeltaTime;
	if (HeartbeatAccum >= HeartbeatSeconds) { HeartbeatAccum = 0; SendHeartbeat(); }

	PersistAccum += DeltaTime;
	if (PersistAccum >= PersistSeconds) { PersistAccum = 0; Queue->Persist(); }

	UploadAccum += DeltaTime;
	if (UploadAccum >= Remote.UploadIntervalSeconds) { UploadAccum = 0; FlushQueue(false); }

	ConfigAccum += DeltaTime;
	if (ConfigAccum >= ConfigRefreshSeconds) { ConfigAccum = 0; FetchConfig(); }

	// Run schedules switch baked-in ads on and off at their start and end times, not only when config is fetched.
	ShownCheckAccum += DeltaTime;
	if (ShownCheckAccum >= 1.0) { ShownCheckAccum = 0; CheckShownChanges(); }

	if (PendingSlots.Num() > 0 && !ConfigETag.IsEmpty()) RequestAdsForPendingSlots();
	return true; // keep ticking
}

void UAdsSubsystem::SampleAll(float DtSeconds)
{
	SCOPE_CYCLE_COUNTER(STAT_AdsSamplePass);
	APlayerController* PC = LocalPC();
	if (!PC || !PC->PlayerCameraManager) return;

	int32 VX = 0, VY = 0;
	PC->GetViewportSize(VX, VY);
	const FIntPoint Viewport(VX, VY);
	const int64 Now = AdsNowMs();
	const int32 DtMs = FMath::RoundToInt(DtSeconds * 1000.f);
	const bool bCounts = TimeCounts();
	const FAdsViewabilityConfig& VC = Remote.Viewability;
	const bool bDraw = CVarAdsDebug.GetValueOnGameThread() > 0;

	FVector CamLoc;
	FRotator CamRot;
	PC->GetPlayerViewPoint(CamLoc, CamRot);

	TArray<UAdPlacementComponent*, TInlineAllocator<64>> ToTrace;
	for (int32 i = Placements.Num() - 1; i >= 0; --i)
	{
		UAdPlacementComponent* C = Placements[i].Get();
		if (!C) { Placements.RemoveAt(i); continue; }
		if (C->GetWorld() != PC->GetWorld()) continue;

		auto Emit = [this, C](const TCHAR* T, int64 Ts, TSharedRef<FJsonObject> D) { EmitFor(C, T, Ts, D); };

		// Only measure a creative the player can actually see: house content in a swappable slot, an idle TV and a
		// baked-in ad switched off by its run schedule are not ads.
		const bool bScheduled = IsPlacementShown(C->PlacementId) && !(C->GetOwner() && C->GetOwner()->IsHidden());
		const bool bShowingAd = bScheduled && (C->Format == EAdFormat::TV ? C->IsPlayingAd() : C->Format == EAdFormat::Placement ? C->HasRenderedCreative() : false);
		FAdVisSample S = AdsVisibility::Sample(*C, *PC, Viewport);
		if (VisibilityModifier && S.bOnScreen) S.UnoccludedPct *= FMath::Clamp(VisibilityModifier(*C, S), 0.f, 1.f);
		C->LastSample = S;
		if (S.bOnScreen) ToTrace.Add(C);

		if (C->Format != EAdFormat::Radio)
		{
			if (!bShowingAd) S = FAdVisSample(); // counts as not visible, closes an open exposure after the grace period
			C->Visual.Update(S, DtMs, Now, bCounts, C->Format == EAdFormat::TV, VC, C->GetCurrentPlayId(), Emit);

			// look_at: the screen centre stays on the face for LookAtMinMs during an open exposure.
			if (C->Visual.IsOpen() && bCounts && S.bCentreOnFace)
			{
				C->Visual.CentreOnFaceMs += DtMs;
				if (!C->Visual.bLookAtSent && C->Visual.CentreOnFaceMs >= Remote.LookAtMinMs)
				{
					C->Visual.bLookAtSent = true;
					RecordInteraction(C, EAdInteraction::LookAt, C->Visual.CentreOnFaceMs / 1000.f);
				}
			}
			else if (!S.bCentreOnFace)
			{
				C->Visual.CentreOnFaceMs = 0;
			}
		}

		if (C->IsMedia()) SampleAudio(C, *PC, DtMs, Now, bCounts);

		// Auto ad breaks for TVs and radios placed by level designers.
		if (C->IsMedia() && C->AutoBreakIntervalSeconds > 0.f && !C->IsPlayingAd() && FPlatformTime::Seconds() >= C->NextAutoBreakTime)
		{
			const bool bStarted = C->StartAdBreak();
			C->NextAutoBreakTime = FPlatformTime::Seconds() + (bStarted ? C->AutoBreakIntervalSeconds : 5.0);
		}

		if (bDebugSession && S.bOnScreen && (PassesSinceHeartbeat % 10) == 0)
		{
			TSharedRef<FJsonObject> D = MakeShared<FJsonObject>();
			D->SetNumberField(TEXT("screen_share_pct"), S.ScreenSharePct);
			D->SetNumberField(TEXT("unoccluded_pct"), S.UnoccludedPct);
			D->SetNumberField(TEXT("view_angle_deg"), S.AngleDeg);
			D->SetNumberField(TEXT("distance_m"), S.DistanceM);
			D->SetBoolField(TEXT("centre_on_face"), S.bCentreOnFace);
			D->SetBoolField(TEXT("time_counts"), bCounts);
			EmitFor(C, TEXT("ad_debug_sample"), Now, D);
		}

		if (bDraw) DrawDebug(C);
	}

	// Occlusion traces for the closest on-screen placements; results are used by the next pass.
	const int32 MaxTraced = GetDefault<UAdsSettings>()->MaxTracedPlacementsPerPass;
	ToTrace.Sort([](const UAdPlacementComponent& A, const UAdPlacementComponent& B) { return A.LastSample.DistanceM < B.LastSample.DistanceM; });
	for (int32 i = 0; i < ToTrace.Num(); ++i)
	{
		if (i < MaxTraced) IssueOcclusionTraces(ToTrace[i], CamLoc);
	}
	// Off-screen placements have nothing unoccluded.
	for (const TWeakObjectPtr<UAdPlacementComponent>& W : Placements)
	{
		if (UAdPlacementComponent* C = W.Get())
		{
			if (!C->LastSample.bOnScreen) C->LastUnoccludedPct = 0.f;
		}
	}
}

void UAdsSubsystem::SampleAudio(UAdPlacementComponent* C, const APlayerController& PC, int32 DtMs, int64 Now, bool bTimeCounts)
{
	auto Emit = [this, C](const TCHAR* T, int64 Ts, TSharedRef<FJsonObject> D) { EmitFor(C, T, Ts, D); };
	if (!C->IsPlayingAd())
	{
		C->Audio.Close(TEXT("play_ended"), Now, Emit);
		return;
	}
	float DistanceM = 0.f;
	const float Db = AdsAudibility::PerceivedVolumeDb(*C, PC, GameVolume, DistanceM);
	const bool bMuted = GameVolume <= 0.f || !C->IsPowered();
	C->Audio.Update(Db, bMuted, bCompetingAudio, DtMs, Now, bTimeCounts, C->GetCurrentPlayId(), DistanceM, GameVolume, Remote.Audibility, Emit);

	if (CVarAdsDebugAudio.GetValueOnGameThread() > 0 && GEngine)
	{
		GEngine->AddOnScreenDebugMessage(uint64(C->GetUniqueID()), 0.2f, Db >= Remote.Audibility.MinVolumeDb ? FColor::Green : FColor::Red,
			FString::Printf(TEXT("%s  %.1f dB  %.1f m  %s"), *C->PlacementId.ToString(), Db, DistanceM, C->Audio.HasMetAudibility() ? TEXT("audible") : TEXT("")));
	}
}

void UAdsSubsystem::IssueOcclusionTraces(UAdPlacementComponent* C, const FVector& CamLoc)
{
	UWorld* World = C->GetWorld();
	if (!World) return;
	if (C->TracesPending > 0) return; // previous batch still in flight

	TArray<FVector, TInlineAllocator<9>> Points;
	AdsVisibility::GridPoints(*C, CamLoc, Points);

	FCollisionQueryParams Params(SCENE_QUERY_STAT(AdsOcclusion), /*bTraceComplex*/ false);
	if (const APlayerController* PC = LocalPC())
	{
		if (const APawn* Pawn = PC->GetPawn()) Params.AddIgnoredActor(Pawn);
	}

	const int32 Generation = ++C->TraceGeneration;
	C->TracesPending = Points.Num();
	C->TracesVisible = 0;
	const ECollisionChannel Channel = GetDefault<UAdsSettings>()->OcclusionChannel;
	TWeakObjectPtr<UAdPlacementComponent> Weak(C);
	const AActor* Owner = C->GetOwner();

	for (const FVector& Target : Points)
	{
		// Stop 2 cm short so the ad's own surface never counts as an occluder.
		const FVector End = Target + (CamLoc - Target).GetSafeNormal() * 2.f;
		FTraceDelegate Done = FTraceDelegate::CreateWeakLambda(this, [Weak, Generation, Owner](const FTraceHandle&, FTraceDatum& Datum)
		{
			UAdPlacementComponent* P = Weak.Get();
			if (!P || P->TraceGeneration != Generation) return;
			bool bClear = true;
			for (const FHitResult& Hit : Datum.OutHits)
			{
				if (Hit.bBlockingHit && Hit.GetActor() != Owner) { bClear = false; break; }
			}
			if (bClear) ++P->TracesVisible;
			if (--P->TracesPending == 0)
			{
				P->LastUnoccludedPct = 100.f * P->TracesVisible / 9.f;
			}
		});
		World->AsyncLineTraceByChannel(EAsyncTraceType::Single, CamLoc, End, Channel, Params, FCollisionResponseParams::DefaultResponseParam, &Done);
	}
}

void UAdsSubsystem::DrawDebug(UAdPlacementComponent* C) const
{
	UWorld* World = C->GetWorld();
	if (!World) return;
	FVector Corners[4];
	C->FaceCorners(Corners);
	const FAdVisSample& S = C->LastSample;
	const FColor Color = C->Visual.HasMetViewability() ? FColor::Green : C->Visual.IsOpen() ? FColor::Yellow : S.bOnScreen ? FColor::Orange : FColor::Red;
	for (int32 i = 0; i < 4; ++i) DrawDebugLine(World, Corners[i], Corners[(i + 1) % 4], Color, false, 0.15f, 0, 2.f);
	DrawDebugString(World, C->GetComponentLocation(),
		FString::Printf(TEXT("%s\n%.2f%% screen  %.0f%% clear  %.0f deg  %.1f m"), *C->PlacementId.ToString(), S.ScreenSharePct, S.UnoccludedPct, S.AngleDeg, S.DistanceM),
		nullptr, Color, 0.15f, true);
}

// ─────────────────────────────── Config and ad requests ───────────────────────────────

void UAdsSubsystem::FetchConfig()
{
	const UAdsSettings* S = GetDefault<UAdsSettings>();
	TWeakObjectPtr<UAdsSubsystem> Weak(this);
	HttpClient->Get(FString::Printf(TEXT("/v1/config?build_id=%s"), *FGenericPlatformHttp::UrlEncode(S->BuildId)), ConfigETag, 10.f, [Weak](const FAdsHttpResult& R)
	{
		UAdsSubsystem* Self = Weak.Get();
		if (!Self) return;
		if (R.Status == 304) return;
		if (R.Status == 200 && R.Json.IsValid())
		{
			Self->ConfigETag = R.ETag.IsEmpty() ? TEXT("*") : R.ETag;
			Self->ApplyConfigJson(R.Json);
		}
		else if (R.Status == 401 || R.Status == 403)
		{
			// Not allowlisted or revoked: no ads, keep measuring baked-in placements locally (uploads will be refused too).
			Self->Remote.bAdsEnabled = false;
			Self->bUploadBlocked = true;
			UE_LOG(LogInGameAds, Warning, TEXT("Ads: config refused (%d). Is this build registered and allowlisted?"), R.Status);
		}
		else
		{
			UE_LOG(LogInGameAds, Verbose, TEXT("Ads: config fetch failed (%d), using defaults"), R.Status);
		}
	});
}

void UAdsSubsystem::ApplyConfigJson(const TSharedPtr<FJsonObject>& J)
{
	FAdsRemoteConfig& C = Remote;
	J->TryGetStringField(TEXT("config_version"), C.ConfigVersion);
	J->TryGetBoolField(TEXT("ads_enabled"), C.bAdsEnabled);
	J->TryGetBoolField(TEXT("events_enabled"), C.bEventsEnabled);
	J->TryGetStringField(TEXT("player_id_salt"), C.PlayerIdSalt);

	const TSharedPtr<FJsonObject>* O = nullptr;
	if (J->TryGetObjectField(TEXT("upload"), O))
	{
		C.UploadIntervalSeconds = GetNum(*O, TEXT("interval_s"), C.UploadIntervalSeconds);
		C.MaxBatchEvents = int32(GetNum(*O, TEXT("max_batch_events"), C.MaxBatchEvents));
		C.MaxQueueMB = int32(GetNum(*O, TEXT("max_queue_mb"), C.MaxQueueMB));
		MaxBatchEvents = C.MaxBatchEvents;
	}
	if (J->TryGetObjectField(TEXT("sampling"), O))
	{
		C.SampleTickMs = int32(GetNum(*O, TEXT("tick_ms"), C.SampleTickMs));
		C.DebugRawSamplesPct = float(GetNum(*O, TEXT("debug_raw_samples_pct"), C.DebugRawSamplesPct));
	}
	if (J->TryGetObjectField(TEXT("viewability"), O))
	{
		FAdsViewabilityConfig& V = C.Viewability;
		V.MinGateScreenPct = float(GetNum(*O, TEXT("min_gate_screen_pct"), V.MinGateScreenPct));
		V.MinScreenPct = float(GetNum(*O, TEXT("min_screen_pct"), V.MinScreenPct));
		V.MinUnoccludedPct = float(GetNum(*O, TEXT("min_unoccluded_pct"), V.MinUnoccludedPct));
		V.MaxAngleDeg = float(GetNum(*O, TEXT("max_angle_deg"), V.MaxAngleDeg));
		V.MinContinuousMs = int32(GetNum(*O, TEXT("min_continuous_ms"), V.MinContinuousMs));
		V.VideoMinMs = int32(GetNum(*O, TEXT("video_min_ms"), V.VideoMinMs));
	}
	if (J->TryGetObjectField(TEXT("audibility"), O))
	{
		C.Audibility.MinVolumeDb = float(GetNum(*O, TEXT("min_volume_db"), C.Audibility.MinVolumeDb));
		C.Audibility.MinContinuousMs = int32(GetNum(*O, TEXT("min_continuous_ms"), C.Audibility.MinContinuousMs));
	}
	if (J->TryGetObjectField(TEXT("interactions"), O))
	{
		C.LookAtMinMs = int32(GetNum(*O, TEXT("look_at_min_ms"), C.LookAtMinMs));
		C.InteractionDedupMs = int32(GetNum(*O, TEXT("dedup_ms"), C.InteractionDedupMs));
	}
	const TArray<TSharedPtr<FJsonValue>>* Arr = nullptr;
	if (J->TryGetArrayField(TEXT("placements"), Arr))
	{
		C.Placements.Reset();
		for (const TSharedPtr<FJsonValue>& V : *Arr)
		{
			const TSharedPtr<FJsonObject> P = V->AsObject();
			if (!P.IsValid()) continue;
			FAdsPlacementRemote R;
			P->TryGetStringField(TEXT("placement_id"), R.PlacementId);
			FString Fmt;
			P->TryGetStringField(TEXT("ad_format"), Fmt);
			R.Format = FormatFromWire(Fmt);
			P->TryGetBoolField(TEXT("swappable"), R.bSwappable);
			P->TryGetStringField(TEXT("status"), R.Status);
			P->TryGetBoolField(TEXT("shown"), R.bShown);
			FString Iso;
			FDateTime Dt;
			if (P->TryGetStringField(TEXT("shown_until"), Iso) && FDateTime::ParseIso8601(*Iso, Dt)) R.ShownUntilMs = Dt.ToUnixTimestamp() * 1000;
			if (P->TryGetStringField(TEXT("next_shown_at"), Iso) && FDateTime::ParseIso8601(*Iso, Dt)) R.NextShownAtMs = Dt.ToUnixTimestamp() * 1000;
			const TSharedPtr<FJsonObject>* Gate = nullptr;
			if (P->TryGetObjectField(TEXT("age_gate"), Gate) && Gate && Gate->IsValid())
			{
				R.MinAgeDefault = int32(GetNum(*Gate, TEXT("default_min_age"), 0));
				R.MinAgeUnknownCountry = int32(GetNum(*Gate, TEXT("unknown_country_min_age"), R.MinAgeDefault));
				const TSharedPtr<FJsonObject>* By = nullptr;
				if ((*Gate)->TryGetObjectField(TEXT("min_age_by_country"), By) && By)
				{
					for (const TPair<FString, TSharedPtr<FJsonValue>>& KV : (*By)->Values) R.MinAgeByCountry.Add(KV.Key, int32(KV.Value->AsNumber()));
				}
			}
			C.Placements.Add(R.PlacementId, R);
		}
	}
	if (!PlatformAccountId.IsEmpty()) SetPlayerAccountId(PlatformAccountId);

	for (const TWeakObjectPtr<UAdPlacementComponent>& W : Placements)
	{
		const UAdPlacementComponent* P = W.Get();
		if (P && C.Placements.Num() > 0 && !C.Placements.Contains(P->PlacementId.ToString()))
		{
			UE_LOG(LogInGameAds, Warning, TEXT("Ads: placement %s is not registered in the console (run the InGameAdsExportPlacements commandlet)."), *P->PlacementId.ToString());
		}
	}
	UE_LOG(LogInGameAds, Log, TEXT("Ads: config %s applied, ads %s, %d placements"), *C.ConfigVersion, C.bAdsEnabled ? TEXT("on") : TEXT("off"), C.Placements.Num());
	CheckShownChanges();
}

bool UAdsSubsystem::IsPlacementShown(FName PlacementId) const
{
	const FAdsPlacementRemote* R = Remote.Placements.Find(PlacementId.ToString());
	if (!R) return true;
	if (!PassesAgeGate(PlacementId)) return false; // age gate: hidden for this player whatever the schedule says
	if (R->bSwappable) return true;
	// UTC wall clock. A badly wrong client clock can shift the switch until the next config fetch corrects bShown.
	const int64 Now = AdsNowMs();
	if (R->bShown) return R->ShownUntilMs == 0 || Now < R->ShownUntilMs;
	return R->NextShownAtMs != 0 && Now >= R->NextShownAtMs;
}

void UAdsSubsystem::CheckShownChanges()
{
	for (const TPair<FString, FAdsPlacementRemote>& P : Remote.Placements)
	{
		if (P.Value.bSwappable && P.Value.MinAgeDefault <= 0) continue;
		const FName Id(*P.Key);
		const bool bNow = IsPlacementShown(Id);
		const bool* Was = LastShown.Find(P.Key);
		if (Was && *Was == bNow) continue;
		const bool bWasShown = Was ? *Was : true; // objects start shown
		LastShown.Add(P.Key, bNow);
		if (bWasShown != bNow)
		{
			UE_LOG(LogInGameAds, Log, TEXT("Ads: placement %s %s by its %s"), *P.Key, bNow ? TEXT("switched on") : TEXT("switched off"),
				PassesAgeGate(Id) ? TEXT("run schedule") : TEXT("age gate"));
			OnPlacementShownChanged.Broadcast(Id, bNow);
		}
	}
}

void UAdsSubsystem::RequestAdsForPendingSlots()
{
	PendingSlots.RemoveAll([](const TWeakObjectPtr<UAdPlacementComponent>& W) { return !W.IsValid(); });
	if (PendingSlots.Num() == 0) return;
	if (!Remote.bAdsEnabled) { PendingSlots.Reset(); return; } // shipped textures stay as house content

	// One request per level, all of its swappable slots together.
	TMap<FString, TArray<UAdPlacementComponent*>> ByLevel;
	for (const TWeakObjectPtr<UAdPlacementComponent>& W : PendingSlots)
	{
		UAdPlacementComponent* C = W.Get();
		const FAdsPlacementRemote* R = Remote.Placements.Find(C->PlacementId.ToString());
		if (R && R->Status != TEXT("active")) continue; // paused or not approved: keep house content
		ByLevel.FindOrAdd(LevelIdOf(C->GetWorld())).Add(C);
	}
	PendingSlots.Reset();

	const int32 PerMedia = GetDefault<UAdsSettings>()->AdsPerMediaSlot;
	for (TPair<FString, TArray<UAdPlacementComponent*>>& Level : ByLevel)
	{
		TSharedRef<FJsonObject> Body = MakeShared<FJsonObject>();
		Body->SetStringField(TEXT("session_id"), SessionId);
		if (!AttachablePlayerId().IsEmpty()) Body->SetStringField(TEXT("player_id"), AttachablePlayerId());
		// Used for this decision only (age-restricted advertisers) and not stored by the backend.
		Body->SetStringField(TEXT("player_age_band"), AdsNames::AgeBand(Profile.AgeBand));
		if (!Profile.Country.IsEmpty()) Body->SetStringField(TEXT("player_country"), Profile.Country);
		Body->SetStringField(TEXT("level_id"), Level.Key);
		Body->SetObjectField(TEXT("consent"), ConsentJson());
		TArray<TSharedPtr<FJsonValue>> Slots;
		TMap<FString, TWeakObjectPtr<UAdPlacementComponent>> ById;
		for (UAdPlacementComponent* C : Level.Value)
		{
			TSharedRef<FJsonObject> Slot = MakeShared<FJsonObject>();
			Slot->SetStringField(TEXT("placement_id"), C->PlacementId.ToString());
			Slot->SetStringField(TEXT("ad_format"), AdsNames::Format(C->Format));
			Slot->SetNumberField(TEXT("count"), C->IsMedia() ? PerMedia : 1);
			Slots.Add(MakeShared<FJsonValueObject>(Slot));
			ById.Add(C->PlacementId.ToString(), C);
		}
		Body->SetArrayField(TEXT("slots"), Slots);

		TWeakObjectPtr<UAdsSubsystem> Weak(this);
		HttpClient->PostJson(TEXT("/v1/ad-requests"), ToJson(Body), GetRequestTimeout(), [Weak, ById](const FAdsHttpResult& R)
		{
			if (!Weak.IsValid()) return;
			if (R.Status != 200 || !R.Json.IsValid())
			{
				// Timeout or error: the slot keeps its house content for this level visit.
				UE_LOG(LogInGameAds, Log, TEXT("Ads: ad request failed (%d), slots keep house content"), R.Status);
				return;
			}
			const TArray<TSharedPtr<FJsonValue>>* SlotsOut = nullptr;
			if (!R.Json->TryGetArrayField(TEXT("slots"), SlotsOut)) return;
			for (const TSharedPtr<FJsonValue>& SV : *SlotsOut)
			{
				const TSharedPtr<FJsonObject> SO = SV->AsObject();
				FString Pid;
				if (!SO.IsValid() || !SO->TryGetStringField(TEXT("placement_id"), Pid)) continue;
				const TWeakObjectPtr<UAdPlacementComponent>* WC = ById.Find(Pid);
				UAdPlacementComponent* C = WC ? WC->Get() : nullptr;
				if (!C) continue;
				TArray<FAdsServedAd> Ads;
				const TArray<TSharedPtr<FJsonValue>>* AdsJson = nullptr;
				if (SO->TryGetArrayField(TEXT("ads"), AdsJson))
				{
					for (const TSharedPtr<FJsonValue>& AV : *AdsJson)
					{
						const TSharedPtr<FJsonObject> A = AV->AsObject();
						if (!A.IsValid()) continue;
						FAdsServedAd Ad;
						A->TryGetStringField(TEXT("ad_request_id"), Ad.AdRequestId);
						A->TryGetStringField(TEXT("line_item_id"), Ad.LineItemId);
						A->TryGetStringField(TEXT("campaign_id"), Ad.CampaignId);
						A->TryGetStringField(TEXT("creative_id"), Ad.CreativeId);
						Ad.ExpiresAtMs = GetInt64(A, TEXT("expires_at"));
						const TSharedPtr<FJsonObject>* Rend = nullptr;
						if (A->TryGetObjectField(TEXT("rendition"), Rend))
						{
							(*Rend)->TryGetStringField(TEXT("url"), Ad.Url);
							(*Rend)->TryGetStringField(TEXT("sha256"), Ad.Sha256);
							(*Rend)->TryGetStringField(TEXT("mime"), Ad.Mime);
							Ad.DurationMs = int32(GetNum(*Rend, TEXT("duration_ms"), 0));
							Ad.Bytes = GetInt64(*Rend, TEXT("bytes"));
							(*Rend)->TryGetStringField(TEXT("youtube_playlist_id"), Ad.ExternalId);
							// Hosted video without a hash: the game's player streams it from the URL (relative URLs are on the ads backend).
							if (Ad.IsExternal() && !Ad.IsYouTube())
							{
								FString Base = GetDefault<UAdsSettings>()->ApiBaseUrl;
								Base.RemoveFromEnd(TEXT("/"));
								Ad.ExternalId = Ad.Url.StartsWith(TEXT("http")) ? Ad.Url : Base / Ad.Url;
							}
						}
						// Downloaded creatives must carry a hash to verify; external ones are played by the game's player.
						if (Ad.IsExternal() ? !Ad.ExternalId.IsEmpty() : (!Ad.Url.IsEmpty() && !Ad.Sha256.IsEmpty())) Ads.Add(Ad);
					}
				}
				if (Ads.Num() > 0) C->ReceiveAds(Ads);
			}
		});
	}
}

void UAdsSubsystem::ForceCreative(FName PlacementId, const FString& CreativeId)
{
	UAdPlacementComponent* Target = nullptr;
	for (const TWeakObjectPtr<UAdPlacementComponent>& W : Placements)
	{
		if (W.IsValid() && W->PlacementId == PlacementId) { Target = W.Get(); break; }
	}
	if (!Target || !Target->bSwappable)
	{
		UE_LOG(LogInGameAds, Warning, TEXT("ads.ForceCreative: no swappable placement %s in this level"), *PlacementId.ToString());
		return;
	}
	TSharedRef<FJsonObject> Body = MakeShared<FJsonObject>();
	Body->SetStringField(TEXT("session_id"), SessionId);
	Body->SetStringField(TEXT("level_id"), LevelIdOf(Target->GetWorld()));
	TSharedRef<FJsonObject> Slot = MakeShared<FJsonObject>();
	Slot->SetStringField(TEXT("placement_id"), PlacementId.ToString());
	Slot->SetStringField(TEXT("force_creative_id"), CreativeId); // honoured for dev and staging builds only
	Body->SetArrayField(TEXT("slots"), { MakeShared<FJsonValueObject>(Slot) });
	TWeakObjectPtr<UAdPlacementComponent> WeakC(Target);
	HttpClient->PostJson(TEXT("/v1/ad-requests"), ToJson(Body), 10.f, [WeakC, CreativeId](const FAdsHttpResult& R)
	{
		UAdPlacementComponent* C = WeakC.Get();
		const TArray<TSharedPtr<FJsonValue>>* SlotsOut = nullptr;
		const TArray<TSharedPtr<FJsonValue>>* AdsJson = nullptr;
		if (!C || R.Status != 200 || !R.Json.IsValid() || !R.Json->TryGetArrayField(TEXT("slots"), SlotsOut) || SlotsOut->Num() == 0
			|| !(*SlotsOut)[0]->AsObject()->TryGetArrayField(TEXT("ads"), AdsJson) || AdsJson->Num() == 0)
		{
			UE_LOG(LogInGameAds, Warning, TEXT("ads.ForceCreative: server did not serve %s (prod build, unapproved, or wrong format?)"), *CreativeId);
			return;
		}
		const TSharedPtr<FJsonObject> A = (*AdsJson)[0]->AsObject();
		FAdsServedAd Ad;
		A->TryGetStringField(TEXT("ad_request_id"), Ad.AdRequestId);
		A->TryGetStringField(TEXT("line_item_id"), Ad.LineItemId);
		A->TryGetStringField(TEXT("campaign_id"), Ad.CampaignId);
		A->TryGetStringField(TEXT("creative_id"), Ad.CreativeId);
		const TSharedPtr<FJsonObject>* Rend = nullptr;
		if (A->TryGetObjectField(TEXT("rendition"), Rend))
		{
			(*Rend)->TryGetStringField(TEXT("url"), Ad.Url);
			(*Rend)->TryGetStringField(TEXT("sha256"), Ad.Sha256);
			(*Rend)->TryGetStringField(TEXT("mime"), Ad.Mime);
			Ad.DurationMs = int32(GetNum(*Rend, TEXT("duration_ms"), 0));
		}
		C->ForceCreative(Ad);
	});
}

// ─────────────────────────────── Upload ───────────────────────────────

void UAdsSubsystem::FlushQueue(bool bForce)
{
	if (bUploadInFlight || bUploadBlocked || Queue->Num() == 0) return;
	if (!bForce && FPlatformTime::Seconds() < UploadBackoffUntil) return;

	const TArray<FString> Events = Queue->Peek(MaxBatchEvents);
	const int32 N = Events.Num();
	const FString BatchId = AdsCrypto::UuidV7(AdsNowMs());
	const FString Body = FString::Printf(TEXT("{\"batch_id\":\"%s\",\"sent_ts\":%lld,\"sdk\":{\"name\":\"ingameads-unreal\",\"version\":\"0.1.0\"},\"events\":[%s]}"), *BatchId, AdsNowMs(), *FString::Join(Events, TEXT(",")));

	bUploadInFlight = true;
	TWeakObjectPtr<UAdsSubsystem> Weak(this);
	HttpClient->PostJson(TEXT("/v1/events"), Body, 30.f, [Weak, N](const FAdsHttpResult& R)
	{
		UAdsSubsystem* Self = Weak.Get();
		if (!Self) return;
		Self->bUploadInFlight = false;
		switch (R.Status)
		{
		case 202:
			Self->Queue->Ack(N);
			Self->UploadBackoffSeconds = 2;
			Self->UploadBackoffUntil = 0;
			if (R.Json.IsValid())
			{
				const TArray<TSharedPtr<FJsonValue>>* Rejected = nullptr;
				if (R.Json->TryGetArrayField(TEXT("rejected"), Rejected) && Rejected->Num() > 0)
				{
					UE_LOG(LogInGameAds, Warning, TEXT("Ads: %d of %d events rejected; see Data quality in the console"), Rejected->Num(), N);
				}
			}
			break;
		case 400:
			// The batch itself is malformed; retrying cannot help.
			UE_LOG(LogInGameAds, Error, TEXT("Ads: batch refused (400): %s"), *R.Body.Left(500));
			Self->Queue->Ack(N);
			break;
		case 413:
			Self->MaxBatchEvents = FMath::Max(10, Self->MaxBatchEvents / 2);
			break;
		case 401:
		case 403:
			// Bad signature, revoked key or build not allowlisted. Keep the queue for a fixed build; stop hammering.
			Self->bUploadBlocked = true;
			UE_LOG(LogInGameAds, Error, TEXT("Ads: uploads refused (%d): %s"), R.Status, *R.Body.Left(300));
			break;
		default: // 0 (offline/timeout), 429, 5xx
			Self->UploadBackoffUntil = FPlatformTime::Seconds() + Self->UploadBackoffSeconds * FMath::FRandRange(0.8, 1.2);
			Self->UploadBackoffSeconds = FMath::Min(MaxBackoffSeconds, Self->UploadBackoffSeconds * 2);
			break;
		}
	});
}

void UAdsSubsystem::DumpQueue() const
{
	UE_LOG(LogInGameAds, Display, TEXT("Ads: session %s, %d placements, %d queued (%lld bytes), upload %s"), *SessionId, Placements.Num(), Queue->Num(), Queue->Bytes(),
		bUploadBlocked ? TEXT("BLOCKED") : bUploadInFlight ? TEXT("in flight") : TEXT("idle"));
	Queue->DumpToLog();
}
