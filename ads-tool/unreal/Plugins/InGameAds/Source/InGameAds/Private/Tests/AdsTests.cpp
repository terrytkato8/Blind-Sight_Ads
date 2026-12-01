// Automation tests: Session Frontend > Automation > InGameAds, or
//   UnrealEditor-Cmd <Project>.uproject -ExecCmds="Automation RunTests InGameAds; Quit" -unattended -nullrhi
// Vectors marked "backend" were produced by backend/src/lib/auth.ts and ids.ts, so a pass
// here means the plugin and server agree byte for byte.
#include "Misc/AutomationTest.h"
#include "AdsCrypto.h"
#include "AdsGeometry.h"
#include "AdsExposure.h"

#if WITH_DEV_AUTOMATION_TESTS

namespace
{
	constexpr EAutomationTestFlags Flags = EAutomationTestFlags::EditorContext | EAutomationTestFlags::ClientContext | EAutomationTestFlags::EngineFilter;

	TArray<uint8> Utf8(const FString& S)
	{
		FTCHARToUTF8 C(*S);
		return TArray<uint8>(reinterpret_cast<const uint8*>(C.Get()), C.Length());
	}

	struct FEmitted { FString Type; TSharedRef<FJsonObject> Data; };

	FAdVisSample Visible(float Share = 3.f, float Unoccluded = 100.f, float Angle = 10.f)
	{
		FAdVisSample S;
		S.bOnScreen = true;
		S.ScreenSharePct = Share;
		S.UnoccludedPct = Unoccluded;
		S.AngleDeg = Angle;
		S.DistanceM = 4.f;
		return S;
	}
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FAdsCryptoTest, "InGameAds.Crypto", Flags)
bool FAdsCryptoTest::RunTest(const FString&)
{
	TestEqual(TEXT("sha256('')"), AdsCrypto::Sha256Hex(TEXT("")), TEXT("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"));
	TestEqual(TEXT("sha256('abc')"), AdsCrypto::Sha256Hex(TEXT("abc")), TEXT("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"));
	// 56-byte message: padding spills into a second block.
	TestEqual(TEXT("sha256 two blocks"), AdsCrypto::Sha256Hex(TEXT("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")),
		TEXT("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"));

	// backend: sign('dev-secret-bs121-do-not-ship', '1764003300000', 'POST', '/v1/events', '{"batch_id":"b1","events":[]}')
	TestEqual(TEXT("request signature matches backend"),
		AdsCrypto::SignRequest(TEXT("dev-secret-bs121-do-not-ship"), TEXT("1764003300000"), TEXT("POST"), TEXT("/v1/events"), Utf8(TEXT("{\"batch_id\":\"b1\",\"events\":[]}"))),
		TEXT("c396c8dee4adda0faad2c97e57289909d6e4d793b004bac97a262a44ed4bab9b"));

	// backend: hashPlayerId('salt123', 'steam_42')
	TestEqual(TEXT("player id hash matches backend"), AdsCrypto::HashPlayerId(TEXT("salt123"), TEXT("steam_42")), TEXT("h_dae3418c82ccfa724f7e1fb8e5bde2f3"));

	const FString U = AdsCrypto::UuidV7(1764003300000);
	TestEqual(TEXT("uuid length"), U.Len(), 36);
	TestEqual(TEXT("uuid version nibble"), U[14], TCHAR('7'));
	TestTrue(TEXT("uuid time prefix"), U.StartsWith(TEXT("019ab")));
	TestTrue(TEXT("uuids are time ordered"), AdsCrypto::UuidV7(1764003300000) < AdsCrypto::UuidV7(1764003300001));
	return true;
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FAdsGeometryTest, "InGameAds.Geometry", Flags)
bool FAdsGeometryTest::RunTest(const FString&)
{
	const FIntPoint VP(1000, 500);
	// Fully inside.
	TArray<FVector2D> Inside{ {100, 100}, {300, 100}, {300, 200}, {100, 200} };
	TestEqual(TEXT("inside area"), AdsGeom::ClippedPolygonArea(Inside, VP), 20000.0);
	// Half off the left edge.
	TArray<FVector2D> Half{ {-100, 0}, {100, 0}, {100, 100}, {-100, 100} };
	TestEqual(TEXT("half clipped"), AdsGeom::ClippedPolygonArea(Half, VP), 10000.0);
	// Entirely off screen.
	TArray<FVector2D> Off{ {-300, -300}, {-100, -300}, {-100, -100}, {-300, -100} };
	TestEqual(TEXT("off screen"), AdsGeom::ClippedPolygonArea(Off, VP), 0.0);
	// Covers the whole viewport.
	TArray<FVector2D> Over{ {-10, -10}, {2000, -10}, {2000, 900}, {-10, 900} };
	TestEqual(TEXT("covers viewport"), AdsGeom::ClippedPolygonArea(Over, VP), 500000.0);

	TestTrue(TEXT("centre in poly"), AdsGeom::PointInPolygon({ 200, 150 }, Inside));
	TestFalse(TEXT("point outside"), AdsGeom::PointInPolygon({ 50, 150 }, Inside));

	TestEqual(TEXT("0 dB"), AdsGeom::GainToDb(1.f), 0.f, 0.01f);
	TestEqual(TEXT("-20 dB"), AdsGeom::GainToDb(0.1f), -20.f, 0.01f);
	TestEqual(TEXT("silence"), AdsGeom::GainToDb(0.f), -120.f);
	return true;
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FAdsVisualExposureTest, "InGameAds.Exposure.Visual", Flags)
bool FAdsVisualExposureTest::RunTest(const FString&)
{
	FAdsViewabilityConfig C;
	TArray<FEmitted> Out;
	auto Emit = [&Out](const TCHAR* T, int64, TSharedRef<FJsonObject> D) { Out.Add({ T, D }); };
	int64 Now = 1764003300000;

	// Below the minimum gate: nothing opens.
	FAdsVisualExposure E;
	E.Update(Visible(0.2f), 100, Now, true, false, C, FString(), Emit);
	TestFalse(TEXT("tiny share does not open"), E.IsOpen());

	// Opens on the first passing sample, becomes viewable after 1 s continuous.
	for (int32 i = 0; i < 12; ++i) { Now += 100; E.Update(Visible(), 100, Now, true, false, C, FString(), Emit); }
	TestTrue(TEXT("open"), E.IsOpen());
	TestTrue(TEXT("met viewability after 1.1 s"), E.HasMetViewability());
	TestEqual(TEXT("one start event"), Out.Num(), 1);
	TestEqual(TEXT("start type"), Out[0].Type, TEXT("exposure_started"));

	// One failing sample is tolerated, two close the exposure.
	Now += 100; E.Update(FAdVisSample(), 100, Now, true, false, C, FString(), Emit);
	TestTrue(TEXT("grace sample"), E.IsOpen());
	Now += 100; E.Update(FAdVisSample(), 100, Now, true, false, C, FString(), Emit);
	TestFalse(TEXT("closed"), E.IsOpen());
	TestEqual(TEXT("end type"), Out.Last().Type, TEXT("exposure_ended"));
	TestEqual(TEXT("end reason"), Out.Last().Data->GetStringField(TEXT("end_reason")), TEXT("out_of_view"));
	TestTrue(TEXT("met flag"), Out.Last().Data->GetBoolField(TEXT("met_viewability")));
	TestEqual(TEXT("duration"), int32(Out.Last().Data->GetNumberField(TEXT("duration_ms"))), 1100);

	// Angle too steep: exposure opens but never becomes viewable.
	FAdsVisualExposure Steep;
	for (int32 i = 0; i < 30; ++i) { Now += 100; Steep.Update(Visible(3.f, 100.f, 70.f), 100, Now, true, false, C, FString(), Emit); }
	TestTrue(TEXT("steep open"), Steep.IsOpen());
	TestFalse(TEXT("steep never viewable"), Steep.HasMetViewability());

	// Paused game: closes as obscured and adds no time.
	Steep.Update(Visible(), 100, Now, false, false, C, FString(), Emit);
	Steep.Update(Visible(), 100, Now, false, false, C, FString(), Emit);
	TestEqual(TEXT("obscured reason"), Out.Last().Data->GetStringField(TEXT("end_reason")), TEXT("obscured"));

	// Video needs 2 s continuous.
	FAdsVisualExposure Video;
	for (int32 i = 0; i < 15; ++i) { Now += 100; Video.Update(Visible(), 100, Now, true, true, C, TEXT("play-1"), Emit); }
	TestFalse(TEXT("video not yet viewable at 1.4 s"), Video.HasMetViewability());
	for (int32 i = 0; i < 7; ++i) { Now += 100; Video.Update(Visible(), 100, Now, true, true, C, TEXT("play-1"), Emit); }
	TestTrue(TEXT("video viewable at 2.1 s"), Video.HasMetViewability());
	Video.Close(TEXT("play_changed"), Now, Emit);
	TestEqual(TEXT("play id carried"), Out.Last().Data->GetStringField(TEXT("ad_play_id")), TEXT("play-1"));
	return true;
}

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FAdsAudioExposureTest, "InGameAds.Exposure.Audio", Flags)
bool FAdsAudioExposureTest::RunTest(const FString&)
{
	FAdsAudibilityConfig C;
	TArray<FEmitted> Out;
	auto Emit = [&Out](const TCHAR* T, int64, TSharedRef<FJsonObject> D) { Out.Add({ T, D }); };
	int64 Now = 1764003300000;

	FAdsAudioExposure A;
	A.Update(-40.f, false, false, 100, Now, true, TEXT("p"), 20.f, 1.f, C, Emit);
	TestFalse(TEXT("below floor does not open"), A.IsOpen());

	A.Update(-18.f, false, false, 100, Now, true, TEXT("p"), 5.f, 1.f, C, Emit);
	TestTrue(TEXT("opens"), A.IsOpen());
	for (int32 i = 0; i < 20; ++i) { Now += 100; A.Update(-18.f, false, true, 100, Now, true, TEXT("p"), 5.f, 1.f, C, Emit); }
	TestTrue(TEXT("audible after 2 s"), A.HasMetAudibility());

	// Muting does not close the exposure (the play continues) but is reported.
	for (int32 i = 0; i < 5; ++i) { Now += 100; A.Update(-120.f, true, false, 100, Now, true, TEXT("p"), 5.f, 0.f, C, Emit); }
	TestTrue(TEXT("muted stays open"), A.IsOpen());

	// Walking away: two samples below the floor close it.
	Now += 100; A.Update(-45.f, false, false, 100, Now, true, TEXT("p"), 30.f, 1.f, C, Emit);
	Now += 100; A.Update(-45.f, false, false, 100, Now, true, TEXT("p"), 30.f, 1.f, C, Emit);
	TestFalse(TEXT("closed below floor"), A.IsOpen());
	const TSharedRef<FJsonObject>& D = Out.Last().Data;
	TestEqual(TEXT("reason"), D->GetStringField(TEXT("end_reason")), TEXT("below_floor"));
	TestEqual(TEXT("muted ms"), int32(D->GetNumberField(TEXT("was_muted_ms"))), 500);
	TestTrue(TEXT("competing audio seen"), D->GetBoolField(TEXT("competing_audio")));
	TestTrue(TEXT("met audibility"), D->GetBoolField(TEXT("met_audibility")));
	return true;
}

#endif
