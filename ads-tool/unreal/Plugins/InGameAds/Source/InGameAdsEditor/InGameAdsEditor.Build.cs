using UnrealBuildTool;

public class InGameAdsEditor : ModuleRules
{
    public InGameAdsEditor(ReadOnlyTargetRules Target) : base(Target)
    {
        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
        PublicDependencyModuleNames.AddRange(new[] { "Core", "CoreUObject", "Engine" });
        PrivateDependencyModuleNames.AddRange(new[] {
            "InGameAds", "UnrealEd", "AssetRegistry", "HTTP", "Json", "JsonUtilities", "ComponentVisualizers", "DeveloperSettings"
        });
    }
}
