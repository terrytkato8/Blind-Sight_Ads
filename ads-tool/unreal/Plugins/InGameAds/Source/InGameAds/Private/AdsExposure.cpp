#include "AdsExposure.h"
#include "AdsCrypto.h"

namespace
{
	double R1(double V) { return FMath::RoundToDouble(V * 10.0) / 10.0; }
	double R2(double V) { return FMath::RoundToDouble(V * 100.0) / 100.0; }
}

void FAdsVisualExposure::Update(const FAdVisSample& S, int32 DtMs, int64 NowMs, bool bTimeCounts, bool bIsVideo, const FAdsViewabilityConfig& C, const FString& AdPlayId, FAdsEmitFn Emit)
{
	const bool bPass = bTimeCounts && S.PassesMinGate(C);

	if (!bOpen)
	{
		if (!bPass) return;
		bOpen = true;
		bMet = false;
		ExposureId = AdsCrypto::UuidV7(NowMs);
		PlayId = AdPlayId;
		DurationMs = ViewableMs = ContinuousMs = VideoMs = 0;
		FailStreak = 0;
		Samples = 0;
		SumShare = SumUnoccluded = SumDistance = 0;
		MaxShare = 0;
		MinAngle = 180;
		CentreOnFaceMs = 0;
		bLookAtSent = false;

		TSharedRef<FJsonObject> D = MakeShared<FJsonObject>();
		D->SetStringField(TEXT("exposure_id"), ExposureId);
		if (!PlayId.IsEmpty()) D->SetStringField(TEXT("ad_play_id"), PlayId);
		D->SetNumberField(TEXT("screen_share_pct"), R2(S.ScreenSharePct));
		D->SetNumberField(TEXT("view_angle_deg"), R1(S.AngleDeg));
		D->SetNumberField(TEXT("distance_m"), R1(S.DistanceM));
		Emit(TEXT("exposure_started"), NowMs, D);
	}
	else
	{
		if (!bPass)
		{
			// Gate failed: no time accrues; two consecutive failures close the exposure.
			ContinuousMs = 0;
			bLastFailWasObscured = !bTimeCounts;
			if (++FailStreak >= 2) Close(bLastFailWasObscured ? TEXT("obscured") : TEXT("out_of_view"), NowMs, Emit);
			return;
		}
		FailStreak = 0;
		DurationMs += DtMs;
		if (bIsVideo) VideoMs += DtMs;
	}

	// Accumulate this passing sample.
	++Samples;
	SumShare += S.ScreenSharePct;
	SumUnoccluded += S.UnoccludedPct;
	SumDistance += S.DistanceM;
	MaxShare = FMath::Max(MaxShare, S.ScreenSharePct);
	MinAngle = FMath::Min(MinAngle, S.AngleDeg);

	if (S.MeetsViewability(C))
	{
		if (Samples > 1)
		{
			ViewableMs += DtMs;
			ContinuousMs += DtMs;
		}
		const int32 Need = bIsVideo ? FMath::Max(C.MinContinuousMs, C.VideoMinMs) : C.MinContinuousMs;
		if (ContinuousMs >= Need) bMet = true;
	}
	else
	{
		ContinuousMs = 0;
	}
}

void FAdsVisualExposure::Close(const TCHAR* Reason, int64 NowMs, FAdsEmitFn Emit)
{
	if (!bOpen) return;
	bOpen = false;
	const double N = FMath::Max(1, Samples);
	TSharedRef<FJsonObject> D = MakeShared<FJsonObject>();
	D->SetStringField(TEXT("exposure_id"), ExposureId);
	if (!PlayId.IsEmpty()) D->SetStringField(TEXT("ad_play_id"), PlayId);
	D->SetNumberField(TEXT("duration_ms"), DurationMs);
	D->SetNumberField(TEXT("viewable_ms"), ViewableMs);
	D->SetBoolField(TEXT("met_viewability"), bMet);
	D->SetNumberField(TEXT("max_screen_share_pct"), R2(MaxShare));
	D->SetNumberField(TEXT("avg_screen_share_pct"), R2(SumShare / N));
	D->SetNumberField(TEXT("avg_unoccluded_pct"), R1(SumUnoccluded / N));
	D->SetNumberField(TEXT("min_view_angle_deg"), R1(MinAngle));
	D->SetNumberField(TEXT("avg_distance_m"), R1(SumDistance / N));
	if (!PlayId.IsEmpty()) D->SetNumberField(TEXT("video_ms_played"), VideoMs);
	D->SetStringField(TEXT("end_reason"), Reason);
	Emit(TEXT("exposure_ended"), NowMs, D);
}

void FAdsAudioExposure::Update(float Db, bool bMuted, bool bCompeting, int32 DtMs, int64 NowMs, bool bTimeCounts, const FString& AdPlayId,
	float DistanceM, float MasterVolume, const FAdsAudibilityConfig& C, FAdsEmitFn Emit)
{
	const bool bAudible = bTimeCounts && !bMuted && Db >= C.MinVolumeDb;

	if (!bOpen)
	{
		if (!bAudible) return;
		bOpen = true;
		bMet = false;
		bCompetingSeen = bCompeting;
		ExposureId = AdsCrypto::UuidV7(NowMs);
		PlayId = AdPlayId;
		DurationMs = AudibleMs = ContinuousMs = MutedMs = 0;
		BelowStreak = 0;
		AudibleSamples = 1;
		SumDb = Db;

		TSharedRef<FJsonObject> D = MakeShared<FJsonObject>();
		D->SetStringField(TEXT("exposure_id"), ExposureId);
		D->SetStringField(TEXT("ad_play_id"), PlayId);
		D->SetNumberField(TEXT("perceived_volume_db"), R1(Db));
		D->SetNumberField(TEXT("distance_m"), R1(DistanceM));
		D->SetNumberField(TEXT("game_master_volume"), R2(MasterVolume));
		Emit(TEXT("audio_exposure_started"), NowMs, D);
		return;
	}

	if (!bTimeCounts) { ContinuousMs = 0; return; } // paused or in background: no time accrues

	DurationMs += DtMs;
	bCompetingSeen |= bCompeting;
	if (bMuted) MutedMs += DtMs;

	if (bAudible)
	{
		BelowStreak = 0;
		AudibleMs += DtMs;
		ContinuousMs += DtMs;
		++AudibleSamples;
		SumDb += Db;
		if (ContinuousMs >= C.MinContinuousMs) bMet = true;
	}
	else
	{
		ContinuousMs = 0;
		if (!bMuted && ++BelowStreak >= 2) Close(TEXT("below_floor"), NowMs, Emit);
	}
}

void FAdsAudioExposure::Close(const TCHAR* Reason, int64 NowMs, FAdsEmitFn Emit)
{
	if (!bOpen) return;
	bOpen = false;
	TSharedRef<FJsonObject> D = MakeShared<FJsonObject>();
	D->SetStringField(TEXT("exposure_id"), ExposureId);
	D->SetStringField(TEXT("ad_play_id"), PlayId);
	D->SetNumberField(TEXT("duration_ms"), DurationMs);
	D->SetNumberField(TEXT("audible_ms"), AudibleMs);
	D->SetBoolField(TEXT("met_audibility"), bMet);
	D->SetNumberField(TEXT("avg_perceived_volume_db"), R1(SumDb / FMath::Max(1, AudibleSamples)));
	D->SetNumberField(TEXT("was_muted_ms"), MutedMs);
	D->SetBoolField(TEXT("competing_audio"), bCompetingSeen);
	D->SetStringField(TEXT("end_reason"), Reason);
	Emit(TEXT("audio_exposure_ended"), NowMs, D);
}
