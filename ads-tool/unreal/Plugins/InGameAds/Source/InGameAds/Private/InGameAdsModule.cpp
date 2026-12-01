#include "Modules/ModuleManager.h"
#include "HAL/IConsoleManager.h"
#include "Engine/Engine.h"
#include "Engine/GameInstance.h"
#include "Engine/World.h"
#include "Misc/Paths.h"
#include "AdsTypes.h"
#include "AdsSettings.h"
#include "AdsSubsystem.h"

DEFINE_LOG_CATEGORY(LogInGameAds);

TAutoConsoleVariable<int32> CVarAdsDebug(TEXT("ads.Debug"), 0,
	TEXT("1 draws every ad face coloured by state (red off-screen, orange on-screen, yellow exposed, green viewable) with live sample values."),
	ECVF_Cheat);
TAutoConsoleVariable<int32> CVarAdsDebugAudio(TEXT("ads.Debug.Audio"), 0,
	TEXT("1 prints the perceived dB and distance of every TV and radio playing an ad."),
	ECVF_Cheat);

// ── Wire names ──

const TCHAR* AdsNames::Format(EAdFormat F)
{
	switch (F)
	{
	case EAdFormat::TV: return TEXT("tv");
	case EAdFormat::Radio: return TEXT("radio");
	default: return TEXT("placement");
	}
}

const TCHAR* AdsNames::Surface(EAdSurfaceType S)
{
	switch (S)
	{
	case EAdSurfaceType::Billboard: return TEXT("billboard");
	case EAdSurfaceType::Screen: return TEXT("screen");
	case EAdSurfaceType::Speaker: return TEXT("speaker");
	default: return TEXT("prop");
	}
}

const TCHAR* AdsNames::Interaction(EAdInteraction I)
{
	switch (I)
	{
	case EAdInteraction::LookAt: return TEXT("look_at");
	case EAdInteraction::AimAt: return TEXT("aim_at");
	case EAdInteraction::Use: return TEXT("use");
	case EAdInteraction::Inspect: return TEXT("inspect");
	case EAdInteraction::Collide: return TEXT("collide");
	case EAdInteraction::Collect: return TEXT("collect");
	case EAdInteraction::ScanQr: return TEXT("scan_qr");
	case EAdInteraction::PowerOn: return TEXT("power_on");
	case EAdInteraction::PowerOff: return TEXT("power_off");
	case EAdInteraction::ChangeChannel: return TEXT("change_channel");
	default: return TEXT("volume_change");
	}
}

const TCHAR* AdsNames::AgeBand(EAdsAgeBand B)
{
	switch (B)
	{
	case EAdsAgeBand::Under13: return TEXT("under_13");
	case EAdsAgeBand::Age13to17: return TEXT("13_17");
	case EAdsAgeBand::Age18to20: return TEXT("18_20");
	case EAdsAgeBand::Age21to24: return TEXT("21_24");
	case EAdsAgeBand::Age25to34: return TEXT("25_34");
	case EAdsAgeBand::Age35to44: return TEXT("35_44");
	case EAdsAgeBand::Age45Plus: return TEXT("45_plus");
	default: return TEXT("unknown");
	}
}

int32 AdsNames::AgeBandMin(EAdsAgeBand B)
{
	switch (B)
	{
	case EAdsAgeBand::Age13to17: return 13;
	case EAdsAgeBand::Age18to20: return 18;
	case EAdsAgeBand::Age21to24: return 21;
	case EAdsAgeBand::Age25to34: return 25;
	case EAdsAgeBand::Age35to44: return 35;
	case EAdsAgeBand::Age45Plus: return 45;
	default: return -1;
	}
}

int64 AdsNowMs()
{
	return (FDateTime::UtcNow() - FDateTime(1970, 1, 1)).GetTicks() / ETimespan::TicksPerMillisecond;
}

FString FAdsServedAd::Extension() const
{
	if (Mime == TEXT("video/mp4")) return TEXT("mp4");
	if (Mime == TEXT("video/webm")) return TEXT("webm");
	if (Mime == TEXT("audio/ogg")) return TEXT("ogg");
	if (Mime == TEXT("audio/mpeg")) return TEXT("mp3");
	if (Mime == TEXT("audio/wav") || Mime == TEXT("audio/x-wav")) return TEXT("wav");
	if (Mime == TEXT("image/png")) return TEXT("png");
	if (Mime == TEXT("image/jpeg")) return TEXT("jpg");
	const FString FromUrl = FPaths::GetExtension(Url.Left(Url.Find(TEXT("?")) >= 0 ? Url.Find(TEXT("?")) : Url.Len()));
	return FromUrl.IsEmpty() ? TEXT("bin") : FromUrl;
}

UAdsSettings::UAdsSettings()
{
	CategoryName = TEXT("Plugins");
	SectionName = TEXT("InGameAds");
}

// ── Console commands ──

namespace
{
	/** Every running game instance's subsystem (PIE can have several). */
	template <typename Fn>
	void ForEachAdsSubsystem(Fn&& F)
	{
		if (!GEngine) return;
		for (const FWorldContext& Ctx : GEngine->GetWorldContexts())
		{
			if (UGameInstance* GI = Ctx.OwningGameInstance)
			{
				if (UAdsSubsystem* S = GI->GetSubsystem<UAdsSubsystem>()) F(*S);
			}
		}
	}

	FAutoConsoleCommand CmdFlush(TEXT("ads.Flush"), TEXT("Uploads queued ad events now."),
		FConsoleCommandDelegate::CreateLambda([] { ForEachAdsSubsystem([](UAdsSubsystem& S) { S.Flush(); }); }));

	FAutoConsoleCommand CmdDump(TEXT("ads.DumpQueue"), TEXT("Logs the ad session, placements and queued events."),
		FConsoleCommandDelegate::CreateLambda([] { ForEachAdsSubsystem([](UAdsSubsystem& S) { S.DumpQueue(); }); }));

	FAutoConsoleCommand CmdForce(TEXT("ads.ForceCreative"),
		TEXT("ads.ForceCreative <placement_id> <creative_id>: shows an approved creative in a swappable slot (dev and staging builds only)."),
		FConsoleCommandWithArgsDelegate::CreateLambda([](const TArray<FString>& Args)
		{
			if (Args.Num() < 2) { UE_LOG(LogInGameAds, Display, TEXT("Usage: ads.ForceCreative <placement_id> <creative_id>")); return; }
			ForEachAdsSubsystem([&Args](UAdsSubsystem& S) { S.ForceCreative(FName(*Args[0]), Args[1]); });
		}), ECVF_Cheat);

#if !UE_BUILD_SHIPPING
	/** Playtests without an age prompt: age-gated ads (the Amryn bottle) stay hidden until the game sets an age. */
	FAutoConsoleCommand CmdSetAge(TEXT("ads.SetAge"),
		TEXT("ads.SetAge <13_17|18_20|21_24|25_34|35_44|45_plus|unknown> [country]: sets the local player's age band for age gates (not in shipping builds)."),
		FConsoleCommandWithArgsDelegate::CreateLambda([](const TArray<FString>& Args)
		{
			if (Args.Num() < 1) { UE_LOG(LogInGameAds, Display, TEXT("Usage: ads.SetAge <band> [country]")); return; }
			EAdsAgeBand Band = EAdsAgeBand::Unknown;
			for (uint8 B = 0; B <= uint8(EAdsAgeBand::Age45Plus); B++)
			{
				if (Args[0] == AdsNames::AgeBand(EAdsAgeBand(B))) Band = EAdsAgeBand(B);
			}
			ForEachAdsSubsystem([&](UAdsSubsystem& S)
			{
				FAdsPlayerProfile P;
				P.AgeBand = Band;
				P.Country = Args.Num() > 1 ? Args[1].ToUpper() : FString(TEXT("US"));
				S.SetPlayerProfile(P);
			});
		}), ECVF_Cheat);
#endif
}

IMPLEMENT_MODULE(FDefaultModuleImpl, InGameAds);
