#include "AdsCrypto.h"
#include "Math/UnrealMathUtility.h"
#include "Misc/Guid.h"

namespace
{
	constexpr uint32 K[64] = {
		0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
		0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
		0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
		0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
		0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
		0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
		0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
		0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2 };

	FORCEINLINE uint32 Rotr(uint32 X, uint32 N) { return (X >> N) | (X << (32 - N)); }

	void Block(uint32 H[8], const uint8* P)
	{
		uint32 W[64];
		for (int32 i = 0; i < 16; ++i)
		{
			W[i] = (uint32(P[i * 4]) << 24) | (uint32(P[i * 4 + 1]) << 16) | (uint32(P[i * 4 + 2]) << 8) | uint32(P[i * 4 + 3]);
		}
		for (int32 i = 16; i < 64; ++i)
		{
			const uint32 S0 = Rotr(W[i - 15], 7) ^ Rotr(W[i - 15], 18) ^ (W[i - 15] >> 3);
			const uint32 S1 = Rotr(W[i - 2], 17) ^ Rotr(W[i - 2], 19) ^ (W[i - 2] >> 10);
			W[i] = W[i - 16] + S0 + W[i - 7] + S1;
		}
		uint32 a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
		for (int32 i = 0; i < 64; ++i)
		{
			const uint32 S1 = Rotr(e, 6) ^ Rotr(e, 11) ^ Rotr(e, 25);
			const uint32 Ch = (e & f) ^ (~e & g);
			const uint32 T1 = h + S1 + Ch + K[i] + W[i];
			const uint32 S0 = Rotr(a, 2) ^ Rotr(a, 13) ^ Rotr(a, 22);
			const uint32 Maj = (a & b) ^ (a & c) ^ (b & c);
			const uint32 T2 = S0 + Maj;
			h = g; g = f; f = e; e = d + T1; d = c; c = b; b = a; a = T1 + T2;
		}
		H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
	}

	TArray<uint8> Utf8(const FString& S)
	{
		FTCHARToUTF8 Conv(*S);
		return TArray<uint8>(reinterpret_cast<const uint8*>(Conv.Get()), Conv.Length());
	}
}

TArray<uint8> AdsCrypto::Sha256(const uint8* Data, int64 Len)
{
	uint32 H[8] = { 0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19 };
	int64 i = 0;
	for (; i + 64 <= Len; i += 64) Block(H, Data + i);

	uint8 Tail[128] = {};
	const int64 Rem = Len - i;
	if (Rem > 0) FMemory::Memcpy(Tail, Data + i, Rem);
	Tail[Rem] = 0x80;
	const int32 TailLen = Rem + 1 + 8 <= 64 ? 64 : 128;
	const uint64 Bits = uint64(Len) * 8;
	for (int32 b = 0; b < 8; ++b) Tail[TailLen - 1 - b] = uint8(Bits >> (8 * b));
	Block(H, Tail);
	if (TailLen == 128) Block(H, Tail + 64);

	TArray<uint8> Out;
	Out.SetNumUninitialized(32);
	for (int32 j = 0; j < 8; ++j)
	{
		Out[j * 4] = uint8(H[j] >> 24); Out[j * 4 + 1] = uint8(H[j] >> 16); Out[j * 4 + 2] = uint8(H[j] >> 8); Out[j * 4 + 3] = uint8(H[j]);
	}
	return Out;
}

TArray<uint8> AdsCrypto::Sha256(const TArray<uint8>& Data) { return Sha256(Data.GetData(), Data.Num()); }

FString AdsCrypto::ToHex(const TArray<uint8>& Bytes)
{
	static const TCHAR* Digits = TEXT("0123456789abcdef");
	FString S;
	S.Reserve(Bytes.Num() * 2);
	for (uint8 B : Bytes) { S.AppendChar(Digits[B >> 4]); S.AppendChar(Digits[B & 15]); }
	return S;
}

FString AdsCrypto::Sha256Hex(const FString& Str) { return ToHex(Sha256(Utf8(Str))); }

FString AdsCrypto::HmacSha256Hex(const TArray<uint8>& KeyIn, const TArray<uint8>& Message)
{
	TArray<uint8> Key = KeyIn.Num() > 64 ? Sha256(KeyIn) : KeyIn;
	Key.SetNumZeroed(64);
	TArray<uint8> Inner, Outer;
	Inner.SetNumUninitialized(64 + Message.Num());
	Outer.SetNumUninitialized(64 + 32);
	for (int32 i = 0; i < 64; ++i) { Inner[i] = Key[i] ^ 0x36; Outer[i] = Key[i] ^ 0x5c; }
	if (Message.Num()) FMemory::Memcpy(Inner.GetData() + 64, Message.GetData(), Message.Num());
	const TArray<uint8> InnerHash = Sha256(Inner);
	FMemory::Memcpy(Outer.GetData() + 64, InnerHash.GetData(), 32);
	return ToHex(Sha256(Outer));
}

FString AdsCrypto::UuidV7(int64 UnixMs)
{
	uint8 B[16];
	const FGuid R = FGuid::NewGuid(); // 122 random bits from the platform
	FMemory::Memcpy(B, &R, 16);
	B[0] = uint8(UnixMs >> 40); B[1] = uint8(UnixMs >> 32); B[2] = uint8(UnixMs >> 24);
	B[3] = uint8(UnixMs >> 16); B[4] = uint8(UnixMs >> 8); B[5] = uint8(UnixMs);
	B[6] = (B[6] & 0x0f) | 0x70;
	B[8] = (B[8] & 0x3f) | 0x80;
	const FString H = ToHex(TArray<uint8>(B, 16));
	return FString::Printf(TEXT("%s-%s-%s-%s-%s"), *H.Mid(0, 8), *H.Mid(8, 4), *H.Mid(12, 4), *H.Mid(16, 4), *H.Mid(20, 12));
}

FString AdsCrypto::HashPlayerId(const FString& Salt, const FString& Id)
{
	return TEXT("h_") + Sha256Hex(Salt + Id).Left(32);
}

FString AdsCrypto::SignRequest(const FString& Secret, const FString& Ts, const FString& Method, const FString& PathWithQuery, const TArray<uint8>& Body)
{
	TArray<uint8> Msg = Utf8(FString::Printf(TEXT("%s\n%s\n%s\n"), *Ts, *Method.ToUpper(), *PathWithQuery));
	Msg.Append(Body);
	return HmacSha256Hex(Utf8(Secret), Msg);
}
