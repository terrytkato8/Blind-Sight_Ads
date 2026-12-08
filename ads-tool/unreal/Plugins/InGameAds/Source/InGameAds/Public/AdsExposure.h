// Exposure state machines (Unreal integration guide, Steps 6 and 7). Pure logic with
// no engine dependencies beyond Core and Json, so they run in automation tests.
#pragma once

#include "CoreMinimal.h"
#include "Dom/JsonObject.h"
#include "AdsTypes.h"

/** Called for every event a tracker produces: event type, event time (ms), type-specific `data`. */
using FAdsEmitFn = TFunctionRef<void(const TCHAR* EventType, int64 TimeMs, TSharedRef<FJsonObject> Data)>;

/** Visual exposure for one placement and the local player. Hidden -> Exposed (-> viewable-qualifying) -> Closed. */
class INGAMEADS_API FAdsVisualExposure
{
public:
	/**
	 * Feeds one sample taken DtMs after the previous one.
	 * bTimeCounts is false while the game is paused, minimised or a full-screen menu covers the scene;
	 * such samples count as not visible and add no time.
	 */
	void Update(const FAdVisSample& S, int32 DtMs, int64 NowMs, bool bTimeCounts, bool bIsVideo, const FAdsViewabilityConfig& C, const FString& AdPlayId, FAdsEmitFn Emit);

	/** Ends an open exposure (end_reason: out_of_view, destroyed, level_end, session_end, play_changed, obscured). */
	void Close(const TCHAR* Reason, int64 NowMs, FAdsEmitFn Emit);

	bool IsOpen() const { return bOpen; }
	bool HasMetViewability() const { return bMet; }
	const FString& GetExposureId() const { return ExposureId; }

	/** look_at bookkeeping: time the screen centre has stayed on the face during this exposure. */
	int32 CentreOnFaceMs = 0;
	bool bLookAtSent = false;

private:
	bool bOpen = false;
	bool bMet = false;
	FString ExposureId;
	FString PlayId;
	int64 DurationMs = 0;
	int64 ViewableMs = 0;
	int64 ContinuousMs = 0;
	int64 VideoMs = 0;
	int32 FailStreak = 0;
	bool bLastFailWasObscured = false;
	int32 Samples = 0;
	double SumShare = 0, SumUnoccluded = 0, SumDistance = 0;
	float MaxShare = 0, MinAngle = 180;
};

/** Audio exposure for one TV or radio ad play and the local player. */
class INGAMEADS_API FAdsAudioExposure
{
public:
	void Update(float PerceivedDb, bool bMuted, bool bCompeting, int32 DtMs, int64 NowMs, bool bTimeCounts, const FString& AdPlayId,
		float DistanceM, float GameMasterVolume, const FAdsAudibilityConfig& C, FAdsEmitFn Emit);

	/** end_reason: below_floor, play_ended, destroyed, level_end, session_end, obscured. */
	void Close(const TCHAR* Reason, int64 NowMs, FAdsEmitFn Emit);

	bool IsOpen() const { return bOpen; }
	bool HasMetAudibility() const { return bMet; }
	const FString& GetExposureId() const { return ExposureId; }

private:
	bool bOpen = false;
	bool bMet = false;
	bool bCompetingSeen = false;
	FString ExposureId;
	FString PlayId;
	int64 DurationMs = 0;
	int64 AudibleMs = 0;
	int64 ContinuousMs = 0;
	int64 MutedMs = 0;
	int32 BelowStreak = 0;
	int32 AudibleSamples = 0;
	double SumDb = 0;
};
