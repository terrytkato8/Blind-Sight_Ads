#pragma once

#include "CoreMinimal.h"

namespace AdsGeom
{
	/** Clips a convex or concave polygon to the axis-aligned rectangle [0,W]x[0,H] (Sutherland-Hodgman). */
	INGAMEADS_API TArray<FVector2D> ClipToRect(const TArray<FVector2D>& Poly, const FVector2D& Size);
	/** Absolute area by the shoelace formula. */
	INGAMEADS_API double PolygonArea(const TArray<FVector2D>& Poly);
	/** Area of the polygon's part that lies inside the viewport, in pixels squared. */
	INGAMEADS_API double ClippedPolygonArea(const TArray<FVector2D>& Poly, const FIntPoint& ViewportSize);
	/** Even-odd point in polygon test. */
	INGAMEADS_API bool PointInPolygon(const FVector2D& P, const TArray<FVector2D>& Poly);
	/** Perceived dB from a linear gain; -120 for silence. */
	INGAMEADS_API float GainToDb(float Gain);
}
