#include "AdsExportPlacementsCommandlet.h"
#include "AdPlacementComponent.h"
#include "AdsSettings.h"
#include "AssetRegistry/AssetRegistryModule.h"
#include "Engine/World.h"
#include "Engine/Level.h"
#include "GameFramework/Actor.h"
#include "HttpModule.h"
#include "HttpManager.h"
#include "Interfaces/IHttpRequest.h"
#include "Interfaces/IHttpResponse.h"
#include "Internationalization/Regex.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"

DEFINE_LOG_CATEGORY_STATIC(LogAdsExport, Log, All);

UAdsExportPlacementsCommandlet::UAdsExportPlacementsCommandlet()
{
	IsClient = false;
	IsEditor = true;
	IsServer = false;
	LogToConsole = true;
}

namespace
{
	const TCHAR* FormatName(EAdFormat F) { return AdsNames::Format(F); }

	struct FFound
	{
		FString PlacementId, LevelId, MapPath, ActorLabel;
		const UAdPlacementComponent* C = nullptr;
	};
}

int32 UAdsExportPlacementsCommandlet::Main(const FString& Params)
{
	FString MapsRoot = TEXT("/Game");
	FParse::Value(*Params, TEXT("Maps="), MapsRoot);
	const bool bUpload = FParse::Param(*Params, TEXT("Upload"));
	FString Token;
	FParse::Value(*Params, TEXT("Token="), Token);
	const UAdsSettings* Settings = GetDefault<UAdsSettings>();
	FString Api = Settings->ApiBaseUrl;
	FParse::Value(*Params, TEXT("Api="), Api);

	IAssetRegistry& Registry = FModuleManager::LoadModuleChecked<FAssetRegistryModule>(TEXT("AssetRegistry")).Get();
	Registry.SearchAllAssets(true);
	TArray<FAssetData> Maps;
	FARFilter Filter;
	Filter.ClassPaths.Add(UWorld::StaticClass()->GetClassPathName());
	Filter.PackagePaths.Add(FName(*MapsRoot));
	Filter.bRecursivePaths = true;
	Registry.GetAssets(Filter, Maps);
	UE_LOG(LogAdsExport, Display, TEXT("Scanning %d maps under %s"), Maps.Num(), *MapsRoot);

	TArray<FFound> Found;
	TMap<FString, FString> FirstSeenAt;
	int32 Errors = 0;
	const FRegexPattern IdPattern(TEXT("^[a-z0-9]+(_[a-z0-9]+)+$"));

	for (const FAssetData& MapAsset : Maps)
	{
		UWorld* World = Cast<UWorld>(MapAsset.GetAsset());
		if (!World) continue;
		const FString LevelId = MapAsset.AssetName.ToString();
		TArray<ULevel*> Levels{ World->PersistentLevel };
		Levels.Append(World->GetLevels());
		TSet<ULevel*> Done;
		for (ULevel* Level : Levels)
		{
			if (!Level || Done.Contains(Level)) continue;
			Done.Add(Level);
			for (AActor* Actor : Level->Actors)
			{
				if (!Actor) continue;
				TInlineComponentArray<UAdPlacementComponent*> Comps(Actor);
				for (UAdPlacementComponent* C : Comps)
				{
					const FString Id = C->PlacementId.ToString();
					const FString Where = FString::Printf(TEXT("%s (%s)"), *Actor->GetActorNameOrLabel(), *MapAsset.PackageName.ToString());
					if (C->PlacementId.IsNone())
					{
						UE_LOG(LogAdsExport, Error, TEXT("%s: placement has no PlacementId"), *Where);
						++Errors;
						continue;
					}
					FRegexMatcher M(IdPattern, Id);
					if (!M.FindNext())
					{
						UE_LOG(LogAdsExport, Error, TEXT("%s: '%s' must be lowercase words joined by _ (e.g. bs_l03_diner_tv_01)"), *Where, *Id);
						++Errors;
					}
					if (const FString* Prev = FirstSeenAt.Find(Id))
					{
						UE_LOG(LogAdsExport, Error, TEXT("Duplicate placement id '%s': %s and %s"), *Id, **Prev, *Where);
						++Errors;
						continue;
					}
					FirstSeenAt.Add(Id, Where);
					Found.Add({ Id, LevelId, MapAsset.PackageName.ToString(), Actor->GetActorNameOrLabel(), C });
				}
			}
		}
	}

	// Build the import body.
	TSharedRef<FJsonObject> Body = MakeShared<FJsonObject>();
	Body->SetStringField(TEXT("game_id"), Settings->GameId);
	TArray<TSharedPtr<FJsonValue>> Arr;
	for (const FFound& F : Found)
	{
		TSharedRef<FJsonObject> P = MakeShared<FJsonObject>();
		P->SetStringField(TEXT("placement_id"), F.PlacementId);
		P->SetStringField(TEXT("level_id"), F.LevelId);
		P->SetStringField(TEXT("map_asset_path"), F.MapPath);
		P->SetStringField(TEXT("name"), F.ActorLabel);
		P->SetStringField(TEXT("ad_format"), FormatName(F.C->Format));
		P->SetStringField(TEXT("surface_type"), AdsNames::Surface(F.C->SurfaceType));
		P->SetBoolField(TEXT("swappable"), F.C->bSwappable);
		P->SetArrayField(TEXT("world_size_m"), { MakeShared<FJsonValueNumber>(F.C->SurfaceSizeCm.X / 100.0), MakeShared<FJsonValueNumber>(F.C->SurfaceSizeCm.Y / 100.0) });
		Arr.Add(MakeShared<FJsonValueObject>(P));
	}
	Body->SetArrayField(TEXT("placements"), Arr);
	FString Json;
	FJsonSerializer::Serialize(Body, TJsonWriterFactory<>::Create(&Json));
	const FString OutPath = FPaths::ProjectSavedDir() / TEXT("Ads") / TEXT("placements.json");
	FFileHelper::SaveStringToFile(Json, *OutPath, FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
	UE_LOG(LogAdsExport, Display, TEXT("%d placements written to %s, %d errors"), Found.Num(), *OutPath, Errors);

	if (Errors > 0) return 1;
	if (!bUpload) return 0;
	if (Token.IsEmpty())
	{
		UE_LOG(LogAdsExport, Error, TEXT("-Upload needs -Token=<console API token with the ops or admin role>"));
		return 1;
	}

	// The commandlet has no game loop, so pump the HTTP manager until the request finishes.
	TSharedRef<IHttpRequest, ESPMode::ThreadSafe> Req = FHttpModule::Get().CreateRequest();
	Req->SetURL(Api / TEXT("v1/placements:import"));
	Req->SetVerb(TEXT("POST"));
	Req->SetHeader(TEXT("Content-Type"), TEXT("application/json"));
	Req->SetHeader(TEXT("Authorization"), TEXT("Bearer ") + Token);
	Req->SetContentAsString(Json);
	bool bDone = false;
	int32 Result = 1;
	Req->OnProcessRequestComplete().BindLambda([&bDone, &Result](FHttpRequestPtr, FHttpResponsePtr Resp, bool bOk)
	{
		bDone = true;
		if (!bOk || !Resp.IsValid()) { UE_LOG(LogAdsExport, Error, TEXT("Upload failed: no response")); return; }
		if (Resp->GetResponseCode() != 200) { UE_LOG(LogAdsExport, Error, TEXT("Upload failed (%d): %s"), Resp->GetResponseCode(), *Resp->GetContentAsString()); return; }
		UE_LOG(LogAdsExport, Display, TEXT("Imported: %s"), *Resp->GetContentAsString());
		Result = 0;
	});
	Req->ProcessRequest();
	const double Deadline = FPlatformTime::Seconds() + 60.0;
	double Last = FPlatformTime::Seconds();
	while (!bDone && FPlatformTime::Seconds() < Deadline)
	{
		const double Now = FPlatformTime::Seconds();
		FHttpModule::Get().GetHttpManager().Tick(float(Now - Last));
		Last = Now;
		FPlatformProcess::Sleep(0.05f);
	}
	if (!bDone) UE_LOG(LogAdsExport, Error, TEXT("Upload timed out"));
	return Result;
}
