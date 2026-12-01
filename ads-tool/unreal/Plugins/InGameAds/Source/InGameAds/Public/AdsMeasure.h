// Visibility and audibility measurement (Unreal integration guide, Steps 5 and 7).
#pragma once

#include "CoreMinimal.h"
#include "AdsTypes.h"

class UAdPlacementComponent;
class APlayerController;

namespace AdsVisibility
{
	/**
	 * Geometric part of a sample: on-screen test, clipped screen share, view angle, distance,
	 * and whether the screen centre lies on the face. UnoccludedPct is filled in from the async
	 * occlusion traces of the previous pass (results land a frame later, fine at 100 ms).
	 */
	INGAMEADS_API FAdVisSample Sample(const UAdPlacementComponent& C, const APlayerController& PC, const FIntPoint& ViewportSize);

	/** The 3x3 grid of face points that occlusion traces aim at. */
	INGAMEADS_API void GridPoints(const UAdPlacementComponent& C, const FVector& ViewLoc, TArray<FVector, TInlineAllocator<9>>& Out);
}

namespace AdsAudibility
{
	/** Volume the player hears from this device in dB: source volume x attenuation at the listener x game volume. -120 when silent. */
	INGAMEADS_API float PerceivedVolumeDb(const UAdPlacementComponent& C, const APlayerController& PC, float GameVolume, float& OutDistanceM);
}
