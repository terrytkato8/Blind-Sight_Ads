#pragma once

#include "Commandlets/Commandlet.h"
#include "AdsExportPlacementsCommandlet.generated.h"

/**
 * Lists every UAdPlacementComponent in the project's maps and registers them with the backend
 * (Unreal guide, Step 3). Run from CI on every content change:
 *
 *   UnrealEditor-Cmd BlindSight.uproject -run=InGameAdsExportPlacements [-Maps=/Game/Maps] [-Upload -Token=<console token>]
 *
 * Always writes Saved/Ads/placements.json. Fails (exit code 1) on duplicate or badly named
 * placement IDs, so a broken ID never reaches a shipped build. With -Upload, posts the list to
 * POST /v1/placements:import; new placements arrive in the console as drafts for approval.
 */
UCLASS()
class UAdsExportPlacementsCommandlet : public UCommandlet
{
	GENERATED_BODY()

public:
	UAdsExportPlacementsCommandlet();
	virtual int32 Main(const FString& Params) override;
};
