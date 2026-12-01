using UnrealBuildTool;

public class InGameAds : ModuleRules
{
    public InGameAds(ReadOnlyTargetRules Target) : base(Target)
    {
        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;

        PublicDependencyModuleNames.AddRange(new[] { "Core", "CoreUObject", "Engine", "DeveloperSettings" });
        PrivateDependencyModuleNames.AddRange(new[] {
            "HTTP", "Json", "JsonUtilities",            // config, ad requests, uploads
            "MediaAssets", "MediaUtils",                // TV video and radio audio playback
            "AudioMixer", "ImageWrapper", "RenderCore", // audibility, runtime textures
            "ApplicationCore", "EngineSettings"
        });
    }
}
