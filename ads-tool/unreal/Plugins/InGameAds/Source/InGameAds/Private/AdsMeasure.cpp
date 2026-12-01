#include "AdsMeasure.h"
#include "AdPlacementComponent.h"
#include "AdsGeometry.h"
#include "GameFramework/PlayerController.h"
#include "GameFramework/Actor.h"
#include "Components/AudioComponent.h"
#include "MediaSoundComponent.h"
#include "Sound/SoundAttenuation.h"
#include "Misc/App.h"

FAdVisSample AdsVisibility::Sample(const UAdPlacementComponent& C, const APlayerController& PC, const FIntPoint& Viewport)
{
	FAdVisSample S;
	const AActor* Owner = C.GetOwner();
	if (!Owner || Viewport.X <= 0 || Viewport.Y <= 0) return S;

	// Gate 1 (cheapest): skip if nothing of the owner was rendered recently.
	if (!Owner->WasRecentlyRendered(0.2f)) return S;

	FVector CamLoc;
	FRotator CamRot;
	PC.GetPlayerViewPoint(CamLoc, CamRot);

	const FTransform T = C.GetComponentTransform();
	const FVector Normal = C.FaceNormal(&CamLoc);
	const FVector ToCam = (CamLoc - T.GetLocation()).GetSafeNormal();
	float Dot = FVector::DotProduct(Normal, ToCam);
	if (C.bTwoSided) Dot = FMath::Abs(Dot);
	S.AngleDeg = FMath::RadiansToDegrees(FMath::Acos(FMath::Clamp(Dot, -1.f, 1.f)));
	if (C.bCylindrical)
	{
		// A round label always shows its front; what matters is how far above or below the band the camera is.
		S.AngleDeg = FMath::RadiansToDegrees(FMath::Asin(FMath::Min(1.f, FMath::Abs(float(FVector::DotProduct(ToCam, T.GetUnitAxis(EAxis::Z)))))));
		Dot = FMath::Max(Dot, 0.01f);
	}
	S.DistanceM = FVector::Dist(CamLoc, T.GetLocation()) / 100.f;
	if (Dot <= 0.f) return S; // facing away

	// Gate 2: project the face corners and take the clipped polygon area.
	FVector Corners[4];
	C.FaceCorners(Corners, &CamLoc);
	TArray<FVector2D> Poly;
	for (const FVector& W : Corners)
	{
		FVector2D P;
		// v1: a corner behind the camera makes the whole face count as off-screen (conservative).
		if (!PC.ProjectWorldLocationToScreen(W, P, /*bPlayerViewportRelative*/ true)) return S;
		Poly.Add(P);
	}
	const double Area = AdsGeom::ClippedPolygonArea(Poly, Viewport);
	S.ScreenSharePct = float(100.0 * Area / (double(Viewport.X) * double(Viewport.Y)));
	S.bOnScreen = Area > 0.0;
	S.bCentreOnFace = AdsGeom::PointInPolygon(FVector2D(Viewport.X * 0.5, Viewport.Y * 0.5), Poly);

	// Gate 3 happens asynchronously: use the unoccluded share measured by the previous pass.
	S.UnoccludedPct = C.LastUnoccludedPct;
	return S;
}

void AdsVisibility::GridPoints(const UAdPlacementComponent& C, const FVector& ViewLoc, TArray<FVector, TInlineAllocator<9>>& Out)
{
	Out.Reset();
	for (int32 y = 0; y < 3; ++y)
		for (int32 x = 0; x < 3; ++x)
			Out.Add(C.FacePoint((x - 1) * 0.4f, (y - 1) * 0.4f, &ViewLoc)); // 80% of the face, away from the frame edges
}

float AdsAudibility::PerceivedVolumeDb(const UAdPlacementComponent& C, const APlayerController& PC, float GameVolume, float& OutDistanceM)
{
	OutDistanceM = 0.f;
	if (C.IsExternalAudio())
	{
		// External players (YouTube in a web browser) are not engine audio: model a linear falloff from 1 m to the radius.
		if (!C.IsPowered()) return -120.f;
		FVector ListenerLoc, Front, Right;
		PC.GetAudioListenerPosition(ListenerLoc, Front, Right);
		const float DistCm = FVector::Dist(ListenerLoc, C.GetComponentLocation());
		OutDistanceM = DistCm / 100.f;
		const float Att = FMath::Clamp(1.f - (DistCm - 100.f) / FMath::Max(1.f, C.ExternalAudioRadiusCm - 100.f), 0.f, 1.f);
		return AdsGeom::GainToDb(C.ExternalVolume01 * Att * GameVolume * FApp::GetVolumeMultiplier());
	}
	UMediaSoundComponent* Sound = C.GetSoundOut();
	UAudioComponent* AC = Sound ? Sound->GetAudioComponent() : nullptr;
	if (!AC || !AC->IsPlaying() || !C.IsPowered()) return -120.f;

	FVector ListenerLoc, Front, Right;
	PC.GetAudioListenerPosition(ListenerLoc, Front, Right);
	OutDistanceM = FVector::Dist(ListenerLoc, AC->GetComponentLocation()) / 100.f;

	float Gain = AC->VolumeMultiplier;
	if (const FSoundAttenuationSettings* Att = AC->GetAttenuationSettingsToApply())
	{
		Gain *= Att->Evaluate(AC->GetComponentTransform(), ListenerLoc);
	}
	Gain *= GameVolume * FApp::GetVolumeMultiplier();
	return AdsGeom::GainToDb(Gain);
}
