// Self-contained SHA-256, HMAC-SHA256 and UUID v7. The engine's SecureHash.h has
// MD5 and SHA-1 only, and we need SHA-256 for request signing (must match the
// backend's src/lib/auth.ts), creative file verification and player ID hashing.
#pragma once

#include "CoreMinimal.h"

namespace AdsCrypto
{
	/** SHA-256 of raw bytes, as 32 bytes. */
	INGAMEADS_API TArray<uint8> Sha256(const uint8* Data, int64 Len);
	INGAMEADS_API TArray<uint8> Sha256(const TArray<uint8>& Data);
	/** Lowercase hex SHA-256 of a UTF-8 string. */
	INGAMEADS_API FString Sha256Hex(const FString& Utf8);
	/** HMAC-SHA256(Key, Message) as lowercase hex. */
	INGAMEADS_API FString HmacSha256Hex(const TArray<uint8>& Key, const TArray<uint8>& Message);
	INGAMEADS_API FString ToHex(const TArray<uint8>& Bytes);

	/** RFC 9562 UUID v7 string (time-ordered), lowercase with dashes. */
	INGAMEADS_API FString UuidV7(int64 UnixMs);

	/** Same scheme as the backend's hashPlayerId: "h_" + first 32 hex chars of SHA-256(salt + id). */
	INGAMEADS_API FString HashPlayerId(const FString& Salt, const FString& PlatformAccountId);

	/**
	 * Request signature for the game API.
	 * canonical = "{timestamp}\n{METHOD}\n{path_with_query}\n" + body bytes as sent (gzip bytes if compressed).
	 */
	INGAMEADS_API FString SignRequest(const FString& Secret, const FString& TimestampMs, const FString& Method, const FString& PathWithQuery, const TArray<uint8>& Body);
}
