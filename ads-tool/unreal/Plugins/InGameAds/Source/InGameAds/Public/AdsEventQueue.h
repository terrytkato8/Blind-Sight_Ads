#pragma once

#include "CoreMinimal.h"

/**
 * Offline-safe event queue (Unreal guide, Step 12). Events are held in memory as
 * serialized JSON and journaled to Saved/Ads/queue/*.jsonl every few seconds, so a
 * crash loses at most one journal interval. Journals from earlier runs are loaded
 * at start-up and uploaded first. Oldest events are dropped past the size or age cap.
 */
class INGAMEADS_API FAdsEventQueue
{
public:
	FAdsEventQueue(const FString& InDir, int64 InMaxBytes, int32 InMaxAgeHours);

	void Add(FString EventJson, int64 ClientTsMs);
	int32 Num() const { return Pending.Num(); }
	int64 Bytes() const { return TotalBytes; }

	/** Takes up to MaxEvents from the front for an upload. They stay queued until Ack. */
	TArray<FString> Peek(int32 MaxEvents) const;
	/** Removes the first N events after the server accepted (202) or permanently refused (400) them. */
	void Ack(int32 N);

	/** Rewrites this run's journal file. Called every 5 s and at shutdown. */
	void Persist();
	/** Loads journals left by earlier runs (crash or offline) and deletes those files. */
	void LoadPrevious();
	/** Strips player_id from queued events (consent withdrawn). */
	void StripPlayerIds();

	void DumpToLog() const;

private:
	struct FItem { FString Json; int64 ClientTs; };
	void Enforce();

	FString Dir;
	FString JournalPath;
	int64 MaxBytes;
	int32 MaxAgeHours;
	TArray<FItem> Pending;
	int64 TotalBytes = 0;
	bool bDirty = false;
};
