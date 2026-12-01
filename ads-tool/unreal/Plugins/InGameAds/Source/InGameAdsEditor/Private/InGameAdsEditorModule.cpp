#include "Modules/ModuleManager.h"
#include "ComponentVisualizer.h"
#include "SceneManagement.h"
#include "UnrealEdGlobals.h"
#include "Editor/UnrealEdEngine.h"
#include "AdPlacementComponent.h"

/** Draws the ad face (local Y/Z, SurfaceSizeCm) and its normal so level designers can line it up with the mesh. */
class FAdPlacementVisualizer : public FComponentVisualizer
{
public:
	virtual void DrawVisualization(const UActorComponent* Component, const FSceneView* View, FPrimitiveDrawInterface* PDI) override
	{
		const UAdPlacementComponent* C = Cast<UAdPlacementComponent>(Component);
		if (!C) return;
		FVector Corners[4];
		C->FaceCorners(Corners);
		const FLinearColor Color = C->IsMedia() ? FLinearColor(0.2f, 0.5f, 1.f) : C->bSwappable ? FLinearColor(1.f, 0.6f, 0.1f) : FLinearColor(0.1f, 0.8f, 0.4f);
		for (int32 i = 0; i < 4; ++i) PDI->DrawLine(Corners[i], Corners[(i + 1) % 4], Color, SDPG_Foreground, 1.5f);
		const FVector Centre = C->GetComponentLocation();
		const FVector Normal = C->GetComponentTransform().GetUnitAxis(EAxis::X);
		PDI->DrawLine(Centre, Centre + Normal * FMath::Max(25.f, float(C->SurfaceSizeCm.GetMin()) * 0.5f), Color, SDPG_Foreground, 1.f);
		if (C->bTwoSided) PDI->DrawLine(Centre, Centre - Normal * 25.f, Color, SDPG_Foreground, 1.f);
		// The 3x3 grid the occlusion traces aim at (80% of the face).
		for (int32 y = 0; y < 3; ++y)
			for (int32 x = 0; x < 3; ++x)
				PDI->DrawPoint(C->FacePoint((x - 1) * 0.4f, (y - 1) * 0.4f), Color, 6.f, SDPG_Foreground);
	}
};

class FInGameAdsEditorModule : public IModuleInterface
{
public:
	virtual void StartupModule() override
	{
		if (GUnrealEd)
		{
			TSharedPtr<FComponentVisualizer> Vis = MakeShared<FAdPlacementVisualizer>();
			GUnrealEd->RegisterComponentVisualizer(UAdPlacementComponent::StaticClass()->GetFName(), Vis);
			Vis->OnRegister();
		}
	}

	virtual void ShutdownModule() override
	{
		if (GUnrealEd) GUnrealEd->UnregisterComponentVisualizer(UAdPlacementComponent::StaticClass()->GetFName());
	}
};

IMPLEMENT_MODULE(FInGameAdsEditorModule, InGameAdsEditor);
