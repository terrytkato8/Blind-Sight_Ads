#include "AdsGeometry.h"

namespace
{
	// Clip against one edge. Inside(p) and Intersect(a,b) define the edge.
	template <typename FInside, typename FIntersect>
	TArray<FVector2D> ClipEdge(const TArray<FVector2D>& In, FInside Inside, FIntersect Intersect)
	{
		TArray<FVector2D> Out;
		const int32 N = In.Num();
		for (int32 i = 0; i < N; ++i)
		{
			const FVector2D& Cur = In[i];
			const FVector2D& Prev = In[(i + N - 1) % N];
			const bool bCur = Inside(Cur), bPrev = Inside(Prev);
			if (bCur)
			{
				if (!bPrev) Out.Add(Intersect(Prev, Cur));
				Out.Add(Cur);
			}
			else if (bPrev)
			{
				Out.Add(Intersect(Prev, Cur));
			}
		}
		return Out;
	}

	FVector2D LerpX(const FVector2D& A, const FVector2D& B, double X) { const double T = (X - A.X) / (B.X - A.X); return { X, A.Y + T * (B.Y - A.Y) }; }
	FVector2D LerpY(const FVector2D& A, const FVector2D& B, double Y) { const double T = (Y - A.Y) / (B.Y - A.Y); return { A.X + T * (B.X - A.X), Y }; }
}

TArray<FVector2D> AdsGeom::ClipToRect(const TArray<FVector2D>& Poly, const FVector2D& Size)
{
	TArray<FVector2D> P = Poly;
	if (P.Num() < 3) return {};
	P = ClipEdge(P, [](const FVector2D& V) { return V.X >= 0; }, [](const FVector2D& A, const FVector2D& B) { return LerpX(A, B, 0); });
	if (P.Num() < 3) return {};
	P = ClipEdge(P, [&](const FVector2D& V) { return V.X <= Size.X; }, [&](const FVector2D& A, const FVector2D& B) { return LerpX(A, B, Size.X); });
	if (P.Num() < 3) return {};
	P = ClipEdge(P, [](const FVector2D& V) { return V.Y >= 0; }, [](const FVector2D& A, const FVector2D& B) { return LerpY(A, B, 0); });
	if (P.Num() < 3) return {};
	P = ClipEdge(P, [&](const FVector2D& V) { return V.Y <= Size.Y; }, [&](const FVector2D& A, const FVector2D& B) { return LerpY(A, B, Size.Y); });
	return P.Num() < 3 ? TArray<FVector2D>() : P;
}

double AdsGeom::PolygonArea(const TArray<FVector2D>& P)
{
	double A = 0;
	for (int32 i = 0, N = P.Num(); i < N; ++i)
	{
		const FVector2D& U = P[i];
		const FVector2D& V = P[(i + 1) % N];
		A += U.X * V.Y - V.X * U.Y;
	}
	return FMath::Abs(A) * 0.5;
}

double AdsGeom::ClippedPolygonArea(const TArray<FVector2D>& Poly, const FIntPoint& Viewport)
{
	return PolygonArea(ClipToRect(Poly, FVector2D(Viewport.X, Viewport.Y)));
}

bool AdsGeom::PointInPolygon(const FVector2D& P, const TArray<FVector2D>& Poly)
{
	bool bIn = false;
	for (int32 i = 0, j = Poly.Num() - 1; i < Poly.Num(); j = i++)
	{
		const FVector2D& A = Poly[i];
		const FVector2D& B = Poly[j];
		if (((A.Y > P.Y) != (B.Y > P.Y)) && (P.X < (B.X - A.X) * (P.Y - A.Y) / (B.Y - A.Y) + A.X)) bIn = !bIn;
	}
	return bIn;
}

float AdsGeom::GainToDb(float Gain)
{
	return Gain > KINDA_SMALL_NUMBER ? 20.f * FMath::LogX(10.f, Gain) : -120.f;
}
