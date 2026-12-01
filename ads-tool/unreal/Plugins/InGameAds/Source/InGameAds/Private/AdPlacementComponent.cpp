#include "AdPlacementComponent.h"
#include "AdsSubsystem.h"
#include "AdsCreativeCache.h"
#include "AdsHttp.h"
#include "AdsCrypto.h"
#include "Engine/GameInstance.h"
#include "Engine/World.h"
#include "Engine/Texture2D.h"
#include "Components/MeshComponent.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "MediaPlayer.h"
#include "MediaTexture.h"
#include "MediaSoundComponent.h"
#include "FileMediaSource.h"
#include "ImageUtils.h"
#include "Misc/FileHelper.h"
#include "Sound/SoundAttenuation.h"
#if WITH_EDITOR
#include "Misc/DataValidation.h"
#endif

#define LOCTEXT_NAMESPACE "InGameAds"

UAdPlacementComponent::UAdPlacementComponent()
{
	PrimaryComponentTick.bCanEverTick = false; // all work happens in UAdsSubsystem's sampling pass
}

UAdsSubsystem* UAdPlacementComponent::Subsystem() const
{
	const UWorld* W = GetWorld();
	const UGameInstance* GI = W ? W->GetGameInstance() : nullptr;
	return GI ? GI->GetSubsystem<UAdsSubsystem>() : nullptr;
}

UMeshComponent* UAdPlacementComponent::GetTargetMesh() const
{
	return Cast<UMeshComponent>(TargetMesh.GetComponent(GetOwner()));
}

UMediaSoundComponent* UAdPlacementComponent::GetSoundOut() const
{
	return Cast<UMediaSoundComponent>(SoundOut.GetComponent(GetOwner()));
}

float UAdPlacementComponent::GetAttenuationRadiusCm() const
{
	if (const UMediaSoundComponent* S = GetSoundOut())
	{
		if (const FSoundAttenuationSettings* Att = S->GetAttenuationSettingsToApply())
		{
			return Att->GetMaxDimension();
		}
	}
	return 1500.f;
}

FString UAdPlacementComponent::GetCreativeId() const
{
	if (!bSwappable) return StaticCreativeId;
	return CurrentAd.CreativeId;
}

FString UAdPlacementComponent::GetCampaignId() const
{
	if (!bSwappable) return StaticCampaignId;
	return CurrentAd.CampaignId;
}

FVector UAdPlacementComponent::FaceNormal(const FVector* ViewLoc) const
{
	const FTransform& T = GetComponentTransform();
	if (bCylindrical && ViewLoc)
	{
		// The half of the label band that faces the viewer: horizontal direction to the viewer around the prop's axis.
		const FVector Axis = T.GetUnitAxis(EAxis::Z);
		const FVector ToView = *ViewLoc - T.GetLocation();
		const FVector Flat = ToView - Axis * FVector::DotProduct(ToView, Axis);
		if (!Flat.IsNearlyZero()) return Flat.GetSafeNormal();
	}
	return T.GetUnitAxis(EAxis::X);
}

FVector UAdPlacementComponent::FacePoint(float U, float V, const FVector* ViewLoc) const
{
	const FTransform& T = GetComponentTransform();
	if (bCylindrical && ViewLoc)
	{
		const FVector Up = T.GetUnitAxis(EAxis::Z);
		const FVector Right = FVector::CrossProduct(Up, FaceNormal(ViewLoc)).GetSafeNormal();
		return T.GetLocation() + Right * (U * SurfaceSizeCm.X * T.GetScale3D().Y) + Up * (V * SurfaceSizeCm.Y * T.GetScale3D().Z);
	}
	return T.TransformPosition(FVector(0.f, U * SurfaceSizeCm.X, V * SurfaceSizeCm.Y));
}

void UAdPlacementComponent::FaceCorners(FVector Out[4], const FVector* ViewLoc) const
{
	Out[0] = FacePoint(-0.5f, -0.5f, ViewLoc);
	Out[1] = FacePoint(0.5f, -0.5f, ViewLoc);
	Out[2] = FacePoint(0.5f, 0.5f, ViewLoc);
	Out[3] = FacePoint(-0.5f, 0.5f, ViewLoc);
}

void UAdPlacementComponent::BeginPlay()
{
	Super::BeginPlay();
	UAdsSubsystem* S = Subsystem();
	if (!S || PlacementId.IsNone()) return;
	AdObjectId = FString::Printf(TEXT("ao_%lld"), S->NextAdObjectSerial());
	if (IsMedia()) PrepareMedia();
	S->RegisterPlacement(this);
}

void UAdPlacementComponent::EndPlay(const EEndPlayReason::Type Reason)
{
	if (UAdsSubsystem* S = Subsystem())
	{
		const TCHAR* EndReason = Reason == EEndPlayReason::LevelTransition || Reason == EEndPlayReason::RemovedFromWorld ? TEXT("level_end")
			: Reason == EEndPlayReason::Quit || Reason == EEndPlayReason::EndPlayInEditor ? TEXT("session_end") : TEXT("destroyed");
		S->UnregisterPlacement(this, EndReason);
	}
	if (MediaPlayer)
	{
		MediaPlayer->OnMediaOpened.RemoveAll(this);
		MediaPlayer->OnMediaOpenFailed.RemoveAll(this);
		MediaPlayer->OnEndReached.RemoveAll(this);
		MediaPlayer->Close();
	}
	Super::EndPlay(Reason);
}

void UAdPlacementComponent::CloseAll(const TCHAR* Reason, int64 NowMs)
{
	UAdsSubsystem* S = Subsystem();
	if (!S) return;
	auto Emit = [this, S](const TCHAR* Type, int64 Ts, TSharedRef<FJsonObject> D) { S->EmitFor(this, Type, Ts, D); };
	Visual.Close(Reason, NowMs, Emit);
	Audio.Close(Reason, NowMs, Emit);
	if (!CurrentPlayId.IsEmpty())
	{
		const FString R(Reason);
		EndAdPlay(R == TEXT("level_end") ? TEXT("level_end") : R == TEXT("session_end") ? TEXT("session_end") : TEXT("destroyed"), NowMs);
	}
}

// ── Creatives ──

void UAdPlacementComponent::ReceiveAds(const TArray<FAdsServedAd>& Ads)
{
	UAdsSubsystem* S = Subsystem();
	if (!S) return;
	if (Format == EAdFormat::Placement)
	{
		if (Ads.Num() > 0) LoadSwappableTexture(Ads[0]);
		return;
	}
	// TV / radio: download and verify every ad, queue the ones that pass. External ads (YouTube) are queued as served.
	for (const FAdsServedAd& Ad : Ads)
	{
		if (Ad.IsExternal()) { Queue.Add(Ad); continue; }
		TWeakObjectPtr<UAdPlacementComponent> WeakThis(this);
		S->Cache().Fetch(S->Http(), Ad, S->GetRequestTimeout() * 5.f, [WeakThis, Ad](bool bOk, const FString& PathOrError, int32 LoadMs)
		{
			UAdPlacementComponent* Self = WeakThis.Get();
			UAdsSubsystem* Sub = Self ? Self->Subsystem() : nullptr;
			if (!Sub) return;
			FAdsServedAd Ready = Ad;
			TSharedRef<FJsonObject> D = MakeShared<FJsonObject>();
			D->SetNumberField(TEXT("load_ms"), LoadMs);
			// Envelope needs this creative, not the one currently showing.
			const FAdsServedAd Saved = Self->CurrentAd;
			Self->CurrentAd = Ad;
			if (bOk)
			{
				Ready.LocalPath = PathOrError;
				Self->Queue.Add(Ready);
				D->SetStringField(TEXT("creative_type"), Ad.IsVideo() ? TEXT("video") : TEXT("audio"));
				if (Ad.IsVideo()) D->SetNumberField(TEXT("video_duration_ms"), Ad.DurationMs);
				Sub->EmitFor(Self, TEXT("creative_loaded"), AdsNowMs(), D);
			}
			else
			{
				D->SetStringField(TEXT("error_code"), PathOrError);
				Sub->EmitFor(Self, TEXT("creative_load_failed"), AdsNowMs(), D);
			}
			Self->CurrentAd = Saved;
		});
	}
}

void UAdPlacementComponent::ForceCreative(const FAdsServedAd& Ad)
{
	if (Format == EAdFormat::Placement) { LoadSwappableTexture(Ad); return; }
	UAdsSubsystem* S = Subsystem();
	if (!S) return;
	TWeakObjectPtr<UAdPlacementComponent> WeakThis(this);
	S->Cache().Fetch(S->Http(), Ad, S->GetRequestTimeout() * 5.f, [WeakThis, Ad](bool bOk, const FString& PathOrError, int32)
	{
		UAdPlacementComponent* Self = WeakThis.Get();
		if (!Self || !bOk) { UE_LOG(LogInGameAds, Warning, TEXT("ForceCreative %s failed: %s"), *Ad.CreativeId, *PathOrError); return; }
		FAdsServedAd Ready = Ad;
		Ready.LocalPath = PathOrError;
		Self->QueueIndex = Self->Queue.Num() > 0 ? Self->QueueIndex % Self->Queue.Num() : 0;
		Self->Queue.Insert(Ready, Self->QueueIndex);
		if (!Self->IsPlayingAd()) Self->StartAdBreak();
	});
}

void UAdPlacementComponent::LoadSwappableTexture(const FAdsServedAd& Ad)
{
	UAdsSubsystem* S = Subsystem();
	if (!S) return;
	TWeakObjectPtr<UAdPlacementComponent> WeakThis(this);
	S->Cache().Fetch(S->Http(), Ad, S->GetRequestTimeout() * 2.f, [WeakThis, Ad](bool bOk, const FString& PathOrError, int32 LoadMs)
	{
		UAdPlacementComponent* Self = WeakThis.Get();
		UAdsSubsystem* Sub = Self ? Self->Subsystem() : nullptr;
		if (!Sub) return;
		TSharedRef<FJsonObject> D = MakeShared<FJsonObject>();
		D->SetNumberField(TEXT("load_ms"), LoadMs);
		UTexture2D* Tex = nullptr;
		if (bOk)
		{
			TArray<uint8> Bytes;
			if (FFileHelper::LoadFileToArray(Bytes, *PathOrError)) Tex = FImageUtils::ImportBufferAsTexture2D(Bytes);
		}
		if (Tex)
		{
			// Close the previous creative's exposure while CurrentAd still names it, then swap.
			Self->Visual.Close(TEXT("play_changed"), AdsNowMs(), [Self, Sub](const TCHAR* T, int64 Ts, TSharedRef<FJsonObject> X) { Sub->EmitFor(Self, T, Ts, X); });
			Self->CurrentAd = Ad;
			Self->RuntimeTexture = Tex;
			Self->ShowTexture(Tex);
			Self->bCreativeShown = true;
			D->SetStringField(TEXT("creative_type"), TEXT("image"));
			Sub->EmitFor(Self, TEXT("creative_loaded"), AdsNowMs(), D);
		}
		else
		{
			// Keep the shipped texture as the fallback; it is house content and not measured.
			D->SetStringField(TEXT("error_code"), bOk ? TEXT("decode_failed") : PathOrError);
			// Attribute the failure to the ad that failed, then restore.
			const FAdsServedAd Saved = Self->CurrentAd;
			Self->CurrentAd = Ad;
			Sub->EmitFor(Self, TEXT("creative_load_failed"), AdsNowMs(), D);
			Self->CurrentAd = Saved;
		}
	});
}

void UAdPlacementComponent::ShowTexture(UTexture* Tex)
{
	UMeshComponent* Mesh = GetTargetMesh();
	if (!Mesh) return;
	if (!Mid)
	{
		Mid = Mesh->CreateDynamicMaterialInstance(MaterialIndex);
		if (Mid && !OriginalTexture) Mid->GetTextureParameterValue(FHashedMaterialParameterInfo(TextureParameter), OriginalTexture);
	}
	if (Mid) Mid->SetTextureParameterValue(TextureParameter, Tex);
}

void UAdPlacementComponent::RestoreOriginalTexture()
{
	if (Mid && OriginalTexture) Mid->SetTextureParameterValue(TextureParameter, OriginalTexture);
}

// ── TV and radio playback ──

void UAdPlacementComponent::PrepareMedia()
{
	MediaPlayer = NewObject<UMediaPlayer>(this, NAME_None, RF_Transient);
	MediaPlayer->PlayOnOpen = true;
	MediaPlayer->SetLooping(false);
	MediaPlayer->OnMediaOpened.AddDynamic(this, &UAdPlacementComponent::HandleMediaOpened);
	MediaPlayer->OnMediaOpenFailed.AddDynamic(this, &UAdPlacementComponent::HandleMediaOpenFailed);
	MediaPlayer->OnEndReached.AddDynamic(this, &UAdPlacementComponent::HandleEndReached);
	if (Format == EAdFormat::TV)
	{
		MediaTexture = NewObject<UMediaTexture>(this, NAME_None, RF_Transient);
		MediaTexture->SetMediaPlayer(MediaPlayer);
		MediaTexture->UpdateResource();
	}
	if (UMediaSoundComponent* Sound = GetSoundOut()) Sound->SetMediaPlayer(MediaPlayer);
}

bool UAdPlacementComponent::StartAdBreak()
{
	UAdsSubsystem* S = Subsystem();
	if (!S || !S->AreAdsEnabled() || !bPowered || IsPlayingAd() || Queue.Num() == 0 || !MediaPlayer) return false;
	if (!S->CanPerceive(this)) return false; // avoid wasted plays: keep the device's own content
	bInBreak = true;
	BreakRemaining = FMath::Max(1, AdsPerBreak);
	OnAdBreakStarted.Broadcast(this);
	PlayNext();
	return true;
}

void UAdPlacementComponent::PlayNext()
{
	const int64 Now = AdsNowMs();
	// Drop expired ads.
	Queue.RemoveAll([Now](const FAdsServedAd& A) { return A.ExpiresAtMs > 0 && A.ExpiresAtMs < Now; });
	if (!bInBreak || BreakRemaining <= 0 || Queue.Num() == 0)
	{
		if (bInBreak)
		{
			bInBreak = false;
			RestoreOriginalTexture();
			OnAdBreakEnded.Broadcast(this);
		}
		return;
	}
	// Exposures belong to one creative: close the previous play's while CurrentAd still names it.
	if (UAdsSubsystem* S = Subsystem())
	{
		auto Emit = [this, S](const TCHAR* T, int64 Ts, TSharedRef<FJsonObject> D) { S->EmitFor(this, T, Ts, D); };
		Visual.Close(TEXT("play_changed"), Now, Emit);
		Audio.Close(TEXT("play_ended"), Now, Emit);
	}
	QueueIndex = QueueIndex % Queue.Num();
	CurrentAd = Queue[QueueIndex++];
	--BreakRemaining;
	UFileMediaSource* Source = NewObject<UFileMediaSource>(this, NAME_None, RF_Transient);
	Source->SetFilePath(CurrentAd.LocalPath);
	if (!MediaPlayer->OpenSource(Source)) HandleMediaOpenFailed(CurrentAd.LocalPath);
}

void UAdPlacementComponent::HandleMediaOpened(FString)
{
	UAdsSubsystem* S = Subsystem();
	if (!S) return;
	const int64 Now = AdsNowMs();
	CurrentPlayId = AdsCrypto::UuidV7(Now);
	CurrentPlayStartMs = Now;
	if (Format == EAdFormat::TV && MediaTexture) ShowTexture(MediaTexture);
	bCreativeShown = true;

	TSharedRef<FJsonObject> D = MakeShared<FJsonObject>();
	D->SetStringField(TEXT("ad_play_id"), CurrentPlayId);
	D->SetNumberField(TEXT("creative_duration_ms"), CurrentAd.DurationMs > 0 ? CurrentAd.DurationMs : int32(MediaPlayer->GetDuration().GetTotalMilliseconds()));
	D->SetStringField(TEXT("ad_request_id"), CurrentAd.AdRequestId);
	S->EmitFor(this, TEXT("ad_play_started"), Now, D);
}

void UAdPlacementComponent::HandleMediaOpenFailed(FString)
{
	if (UAdsSubsystem* S = Subsystem())
	{
		TSharedRef<FJsonObject> D = MakeShared<FJsonObject>();
		D->SetStringField(TEXT("error_code"), TEXT("media_open_failed"));
		D->SetNumberField(TEXT("load_ms"), 0);
		S->EmitFor(this, TEXT("creative_load_failed"), AdsNowMs(), D);
	}
	Queue.RemoveAll([this](const FAdsServedAd& A) { return A.CreativeId == CurrentAd.CreativeId; });
	PlayNext();
}

void UAdPlacementComponent::HandleEndReached()
{
	EndAdPlay(TEXT("completed"), AdsNowMs());
	PlayNext();
}

void UAdPlacementComponent::EndAdPlay(const TCHAR* EndReason, int64 Now)
{
	if (CurrentPlayId.IsEmpty()) return;
	if (UAdsSubsystem* S = Subsystem())
	{
		auto Emit = [this, S](const TCHAR* T, int64 Ts, TSharedRef<FJsonObject> D) { S->EmitFor(this, T, Ts, D); };
		Visual.Close(TEXT("play_changed"), Now, Emit);
		Audio.Close(TEXT("play_ended"), Now, Emit);
		TSharedRef<FJsonObject> D = MakeShared<FJsonObject>();
		D->SetStringField(TEXT("ad_play_id"), CurrentPlayId);
		D->SetNumberField(TEXT("played_ms"), FMath::Max<int64>(0, Now - CurrentPlayStartMs));
		D->SetStringField(TEXT("end_reason"), EndReason);
		S->EmitFor(this, TEXT("ad_play_ended"), Now, D);
	}
	CurrentPlayId.Reset();
}

void UAdPlacementComponent::SetPowered(bool bOn, bool bByLocalPlayer)
{
	if (bOn == bPowered) return;
	UAdsSubsystem* S = Subsystem();
	if (S && bByLocalPlayer) S->RecordInteraction(this, bOn ? EAdInteraction::PowerOn : EAdInteraction::PowerOff); // attaches the open play
	bPowered = bOn;
	if (!bOn && IsPlayingAd())
	{
		EndAdPlay(TEXT("device_off"), AdsNowMs());
		if (MediaPlayer) MediaPlayer->Close();
		bInBreak = false;
		RestoreOriginalTexture();
		OnAdBreakEnded.Broadcast(this);
	}
}

void UAdPlacementComponent::ChangeChannel()
{
	if (UAdsSubsystem* S = Subsystem()) S->RecordInteraction(this, EAdInteraction::ChangeChannel);
	if (IsPlayingAd())
	{
		EndAdPlay(TEXT("channel_changed"), AdsNowMs());
		if (MediaPlayer) MediaPlayer->Close();
		bInBreak = false;
		RestoreOriginalTexture();
		OnAdBreakEnded.Broadcast(this);
	}
}

void UAdPlacementComponent::NotifyVolumeChanged()
{
	if (UAdsSubsystem* S = Subsystem()) S->RecordInteraction(this, EAdInteraction::VolumeChange);
}

// ── External players ──

bool UAdPlacementComponent::HasExternalAd() const
{
	return Queue.ContainsByPredicate([](const FAdsServedAd& A) { return A.IsExternal(); });
}

FAdsServedAd UAdPlacementComponent::TakeExternalAd()
{
	const int64 Now = AdsNowMs();
	for (int32 i = 0; i < Queue.Num(); ++i)
	{
		const FAdsServedAd A = Queue[i];
		if (A.IsExternal() && (A.ExpiresAtMs == 0 || A.ExpiresAtMs > Now))
		{
			// Rotate: the next power-on takes the next ad the server picked (e.g. SLICE video, then the YouTube channel),
			// so the mix follows the run schedules' weights.
			Queue.RemoveAt(i);
			Queue.Add(A);
			CurrentAd = A;
			return A;
		}
	}
	return FAdsServedAd();
}

void UAdPlacementComponent::BeginExternalPlay(const FString& VideoId, float DurationSeconds)
{
	UAdsSubsystem* S = Subsystem();
	if (!S || !CurrentAd.IsExternal() || !bPowered) return;
	const int64 Now = AdsNowMs();
	EndAdPlay(TEXT("completed"), Now); // previous video of the playlist, if the player skipped its ENDED state
	CurrentPlayId = AdsCrypto::UuidV7(Now);
	CurrentPlayStartMs = Now;
	bCreativeShown = true;
	TSharedRef<FJsonObject> D = MakeShared<FJsonObject>();
	D->SetStringField(TEXT("ad_play_id"), CurrentPlayId);
	D->SetNumberField(TEXT("creative_duration_ms"), FMath::Max(0, FMath::RoundToInt(DurationSeconds * 1000.f)));
	D->SetStringField(TEXT("ad_request_id"), CurrentAd.AdRequestId);
	D->SetStringField(TEXT("video_id"), VideoId);
	S->EmitFor(this, TEXT("ad_play_started"), Now, D);
}

void UAdPlacementComponent::EndExternalPlay(const FString& EndReason)
{
	static const TSet<FString> Valid{ TEXT("completed"), TEXT("device_off"), TEXT("channel_changed"), TEXT("destroyed"), TEXT("error") };
	EndAdPlay(Valid.Contains(EndReason) ? *EndReason : TEXT("error"), AdsNowMs());
}

void UAdPlacementComponent::ReportExternalLoad(bool bOk, int32 LoadMs, const FString& ErrorCode)
{
	UAdsSubsystem* S = Subsystem();
	if (!S || !CurrentAd.IsExternal()) return;
	TSharedRef<FJsonObject> D = MakeShared<FJsonObject>();
	D->SetNumberField(TEXT("load_ms"), FMath::Max(0, LoadMs));
	if (bOk) D->SetStringField(TEXT("creative_type"), TEXT("video"));
	else D->SetStringField(TEXT("error_code"), ErrorCode.IsEmpty() ? TEXT("external_player_error") : ErrorCode);
	S->EmitFor(this, bOk ? TEXT("creative_loaded") : TEXT("creative_load_failed"), AdsNowMs(), D);
}

#if WITH_EDITOR
EDataValidationResult UAdPlacementComponent::IsDataValid(FDataValidationContext& Context) const
{
	EDataValidationResult R = Super::IsDataValid(Context);
	const FString Id = PlacementId.ToString();
	if (PlacementId.IsNone())
	{
		Context.AddError(LOCTEXT("NoId", "Ad Placement has no PlacementId."));
		R = EDataValidationResult::Invalid;
	}
	else if (Id != Id.ToLower() || Id.Contains(TEXT(" ")) || Id.Len() > 64)
	{
		Context.AddError(FText::Format(LOCTEXT("BadId", "PlacementId '{0}' must be lowercase, no spaces, at most 64 characters (e.g. bs_l03_diner_tv_01)."), FText::FromString(Id)));
		R = EDataValidationResult::Invalid;
	}
	if (!bSwappable && (StaticCreativeId.IsEmpty() || StaticCampaignId.IsEmpty()))
	{
		Context.AddWarning(LOCTEXT("NoStatic", "Baked-in placement has no StaticCreativeId/StaticCampaignId; its exposures will not be attributed to a campaign."));
	}
	if (IsMedia() && SoundOut.ComponentProperty.IsNone() && SoundOut.OtherActor == nullptr)
	{
		Context.AddWarning(LOCTEXT("NoSound", "TV/radio placement has no SoundOut component; audibility is only measured for external (YouTube) ads."));
	}
	return R;
}
#endif

#undef LOCTEXT_NAMESPACE
