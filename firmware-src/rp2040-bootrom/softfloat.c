/*
 * Gatehouse open boot ROM: the soft-float function tables.
 *
 * Copyright (c) 2026 Gatehouse authors. MIT licence (see LICENSE in the repository root).
 *
 * The original RP2040 boot ROM provides single and double precision floating point
 * through two tables of function pointers ("SF" and "SD" in the ROM's data table,
 * layout in sftable.h and in the pico-sdk). Its implementation, mufplib / mufplib-double
 * by Mark Owen, is not under a licence Gatehouse can use. This file is a new
 * implementation of the same table with the same calling conventions (plain AAPCS, except
 * that the compare functions also leave their result in the condition flags):
 *
 *   - + - * / and conversions between float, double and 32/64-bit integers use the
 *     routines of libgcc (GCC Runtime Library Exception 3.1);
 *   - the conversions to and from fixed point, the compare functions and the rounding
 *     rules of the table are written here;
 *   - sin, cos, tan, atan2, exp, ln and sqrt call the fdlibm code of newlib
 *     (Sun Microsystems permissive notice, licenses/pico/newlib-COPYING.NEWLIB.txt);
 *     the float versions compute in double and round once.
 *
 * Results are therefore correct (usually to the last bit) but are NOT bit-identical to
 * the original ROM, and they take different numbers of cycles than on real silicon.
 * Everything is integer code: no wall clock, no state, deterministic.
 */

#include <stdint.h>

typedef uint32_t u32;
typedef int32_t i32;
typedef uint64_t u64;
typedef int64_t i64;

extern double __ieee754_sqrt(double);
extern double __ieee754_exp(double);
extern double __ieee754_log(double);
extern double __ieee754_atan2(double, double);
extern double __kernel_sin(double, double, int);
extern double __kernel_cos(double, double);
extern double atan(double);
extern double __aeabi_dadd(double, double);

static inline u32 f_bits(float f) {
    union { float f; u32 u; } v = { f };
    return v.u;
}
static inline float f_from(u32 u) {
    union { float f; u32 u; } v;
    v.u = u;
    return v.f;
}
static inline u64 d_bits(double d) {
    union { double d; u64 u; } v = { d };
    return v.u;
}
static inline double d_from(u64 u) {
    union { double d; u64 u; } v;
    v.u = u;
    return v.d;
}

/* The compiler would turn (float)((double)a + (double)b) back into a single precision add
   (valid for it, but that is the code this avoids): hide() stops that. */
static inline double hide(double d) {
    __asm__("" : "+r"(d));
    return d;
}

/* ---- scaling by powers of two (exact unless the result leaves the normal range) ---- */

static double scaled(double x, int e) {
    if (e > 3000) e = 3000;
    if (e < -3000) e = -3000;
    while (e > 1023) { x *= d_from((u64)0x7feu << 52); e -= 1023; }
    while (e < -1022) { x *= d_from((u64)1u << 52); e += 1022; }
    return x * d_from((u64)(e + 1023) << 52);
}

static float scalef(float x, int e) { return (float)hide(scaled((double)x, e)); }

/* ---- float / double to integer and fixed point: round towards -infinity, clamp ---- */

/* value = mant * 2^e (negative if neg); returns floor(value * 2^fb) clamped to the type.
   bits is 32 or 64; sgn selects signed. The result is the two's complement pattern in a u64. */
static u64 to_fix(u64 mant, int e, int neg, int fb, int bits, int sgn) {
    u64 maxp = sgn ? ((u64)1 << (bits - 1)) - 1 : (bits == 64 ? ~(u64)0 : ((u64)1 << bits) - 1);
    u64 mag; /* floor(|value| * 2^fb) */
    int frac = 0;
    int s = e + fb;
    int overflow = 0;
    if (mant == 0) {
        mag = 0;
    } else if (s >= 0) {
        if (s >= 64 || ((mant << s) >> s) != mant) { overflow = 1; mag = 0; }
        else mag = mant << s;
    } else if (s <= -64) {
        mag = 0; frac = 1;
    } else {
        mag = mant >> -s;
        frac = (mant & (((u64)1 << -s) - 1)) != 0;
    }
    if (!neg) {
        if (overflow || mag > maxp) return maxp;
        return mag;
    }
    if (!sgn) return 0; /* floor of a negative value is below zero */
    if (overflow) return (u64)0 - (maxp + 1);
    /* floor(-x) = -(ceil(x)) */
    if (mag + frac > maxp + 1 || mag > maxp + 1) return (u64)0 - (maxp + 1);
    return (u64)0 - (mag + frac);
}

static u64 float_fix(float f, int fb, int bits, int sgn) {
    u32 b = f_bits(f);
    int neg = (int)(b >> 31);
    int ex = (int)((b >> 23) & 0xff);
    u32 fr = b & 0x7fffff;
    if (ex == 0xff) return to_fix(1, 1000, neg, 0, bits, sgn); /* infinity, NaN: clamp by sign */
    if (ex == 0) return 0; /* zero, denormal */
    return to_fix(fr | 0x800000, ex - 150, neg, fb, bits, sgn);
}

static u64 double_fix(double d, int fb, int bits, int sgn) {
    u64 b = d_bits(d);
    int neg = (int)(b >> 63);
    int ex = (int)((b >> 52) & 0x7ff);
    u64 fr = b & (((u64)1 << 52) - 1);
    if (ex == 0x7ff) return to_fix(1, 1000, neg, 0, bits, sgn);
    if (ex == 0) return 0;
    return to_fix(fr | ((u64)1 << 52), ex - 1075, neg, fb, bits, sgn);
}

i32 gh_float2fix(float f, int fb) { return (i32)float_fix(f, fb, 32, 1); }
i32 gh_float2int(float f) { return (i32)float_fix(f, 0, 32, 1); }
u32 gh_float2ufix(float f, int fb) { return (u32)float_fix(f, fb, 32, 0); }
u32 gh_float2uint(float f) { return (u32)float_fix(f, 0, 32, 0); }
i64 gh_float2fix64(float f, int fb) { return (i64)float_fix(f, fb, 64, 1); }
i64 gh_float2int64(float f) { return (i64)float_fix(f, 0, 64, 1); }
u64 gh_float2ufix64(float f, int fb) { return float_fix(f, fb, 64, 0); }
u64 gh_float2uint64(float f) { return float_fix(f, 0, 64, 0); }

i32 gh_double2fix(double d, int fb) { return (i32)double_fix(d, fb, 32, 1); }
i32 gh_double2int(double d) { return (i32)double_fix(d, 0, 32, 1); }
u32 gh_double2ufix(double d, int fb) { return (u32)double_fix(d, fb, 32, 0); }
u32 gh_double2uint(double d) { return (u32)double_fix(d, 0, 32, 0); }
i64 gh_double2fix64(double d, int fb) { return (i64)double_fix(d, fb, 64, 1); }
i64 gh_double2int64(double d) { return (i64)double_fix(d, 0, 64, 1); }
u64 gh_double2ufix64(double d, int fb) { return double_fix(d, fb, 64, 0); }
u64 gh_double2uint64(double d) { return double_fix(d, 0, 64, 0); }

/* ---- integer and fixed point to float / double (round to nearest even) ---- */

/* 64-bit integers are rounded to 53 bits "to odd" first (the lost bits are ORed into the
   last kept bit); rounding that to 24 bits afterwards equals one correct rounding. */
static double u64_to_double_for_float(u64 m) {
    if (m >> 53) m = (m & ~(u64)0x7ff) | ((m & 0x7ff) ? 0x800 : 0);
    return (double)m;
}
static float u64_to_float(u64 m) { return (float)hide(u64_to_double_for_float(m)); }
static float i64_to_float(i64 x) { return x < 0 ? -u64_to_float((u64)0 - (u64)x) : u64_to_float((u64)x); }

float gh_fix2float(i32 x, int fb) { return scalef(i64_to_float(x), -fb); }
float gh_int2float(i32 x) { return i64_to_float(x); }
float gh_ufix2float(u32 x, int fb) { return scalef(u64_to_float(x), -fb); }
float gh_uint2float(u32 x) { return u64_to_float(x); }
float gh_fix642float(i64 x, int fb) { return scalef(i64_to_float(x), -fb); }
float gh_int642float(i64 x) { return i64_to_float(x); }
float gh_ufix642float(u64 x, int fb) { return scalef(u64_to_float(x), -fb); }
float gh_uint642float(u64 x) { return u64_to_float(x); }

double gh_fix2double(i32 x, int fb) { return scaled((double)x, -fb); }
double gh_int2double(i32 x) { return (double)x; }
double gh_ufix2double(u32 x, int fb) { return scaled((double)x, -fb); }
double gh_uint2double(u32 x) { return (double)x; }
double gh_fix642double(i64 x, int fb) { return scaled((double)x, -fb); }
double gh_int642double(i64 x) { return (double)x; }
double gh_ufix642double(u64 x, int fb) { return scaled((double)x, -fb); }
double gh_uint642double(u64 x) { return (double)x; }

double gh_float2double(float f) { return (double)f; }
float gh_double2float(double d) { return (float)d; }

/* ---- arithmetic ---- */

/* Single precision +, -, *, / and sqrt are done in double and rounded once: with 53 bits
   against 24 the double rounding is harmless (the result equals the single-step rounding).
   This keeps libgcc's separate single precision routines (about 3 KB) out of the 16 KiB ROM. */
float gh_fadd(float a, float b) { return (float)hide((double)a + (double)b); }
float gh_fsub(float a, float b) { return (float)hide((double)a - (double)b); }
float gh_fmul(float a, float b) { return (float)hide((double)a * (double)b); }
float gh_fdiv(float a, float b) { return (float)hide((double)a / (double)b); }
double gh_dadd(double a, double b) { return a + b; }
double gh_dsub(double a, double b) { return a - b; }
double gh_dmul(double a, double b) { return a * b; }
double gh_ddiv(double a, double b) { return a / b; }

double gh_dsqrt(double a) { return __ieee754_sqrt(a); }
float gh_fsqrt(float a) { return (float)__ieee754_sqrt((double)a); }

/* sin, cos, tan: argument reduction by pi/2 in four pieces (fdlibm's constants) and newlib's
   kernels on [-pi/4, pi/4]. Valid for |x| < 2^20 * pi/2 (about 1.6 million radians); larger
   arguments, infinity and NaN give NaN (the fdlibm code for them needs 2.5 KB more). */
#define PIO2_1 0x3ff921fb54400000ull
#define PIO2_2 0x3dd0b4611a600000ull
#define PIO2_3 0x3ba3198a2e000000ull
#define PIO2_3T 0x397b839a252049c1ull

static int reduce(double x, double *y0, double *y1) {
    u64 b = d_bits(x);
    u32 hi = (u32)(b >> 32) & 0x7fffffffu;
    if (hi >= 0x413921fbu) { /* |x| >= 2^20 * pi/2 (also infinity and NaN) */
        *y0 = *y1 = d_from(0x7ff8000000000000ull);
        return 0;
    }
    if (hi < 0x3fe921fbu) { /* |x| < pi/4: no reduction */
        *y0 = x;
        *y1 = 0.0;
        return 0;
    }
    double n = (double)(i32)(x * 0.63661977236758134308 + (x < 0 ? -0.5 : 0.5)); /* 2/pi */
    double r = ((x - n * d_from(PIO2_1)) - n * d_from(PIO2_2)) - n * d_from(PIO2_3);
    double w = n * d_from(PIO2_3T);
    double y = r - w;
    *y0 = y;
    *y1 = (r - y) - w;
    return (int)(i32)n;
}

double gh_dsin(double a) {
    double y0, y1;
    int n = reduce(a, &y0, &y1);
    switch (n & 3) {
        case 0: return __kernel_sin(y0, y1, 1);
        case 1: return __kernel_cos(y0, y1);
        case 2: return -__kernel_sin(y0, y1, 1);
        default: return -__kernel_cos(y0, y1);
    }
}
double gh_dcos(double a) {
    double y0, y1;
    int n = reduce(a, &y0, &y1);
    switch (n & 3) {
        case 0: return __kernel_cos(y0, y1);
        case 1: return -__kernel_sin(y0, y1, 1);
        case 2: return -__kernel_cos(y0, y1);
        default: return __kernel_sin(y0, y1, 1);
    }
}
double gh_dtan(double a) {
    double y0, y1;
    int n = reduce(a, &y0, &y1);
    double s = __kernel_sin(y0, y1, 1), c = __kernel_cos(y0, y1);
    return (n & 1) ? -c / s : s / c;
}
double gh_dexp(double a) { return __ieee754_exp(a); }
double gh_dln(double a) { return __ieee754_log(a); }
double gh_datan2(double y, double x) { return __ieee754_atan2(y, x); }
float gh_fsin(float a) { return (float)gh_dsin((double)a); }
float gh_fcos(float a) { return (float)gh_dcos((double)a); }
float gh_ftan(float a) { return (float)gh_dtan((double)a); }
float gh_fexp(float a) { return (float)__ieee754_exp((double)a); }
float gh_fln(float a) { return (float)__ieee754_log((double)a); }
float gh_fatan2(float y, float x) { return (float)__ieee754_atan2((double)y, (double)x); }

/* ---- compare: -1, 0, +1 in r0 and the flags of "cmp r0, #0" ----
   "fast": the bit patterns are compared as sign-magnitude numbers (+0 == -0, NaN counts
   as larger than infinity, denormals as they are). "combined": NaN and infinity become a
   signed infinity and denormals a signed zero first (the pico-sdk wrappers test for NaN
   themselves and rely on r3 being preserved). */

int gh_fcmp_core(u32 x, u32 y) {
    if ((x ^ y) >> 31) {
        if (((x | y) << 1) == 0) return 0;
        return ((i32)x < 0) ? -1 : 1;
    }
    int r = ((i32)x > (i32)y) ? 1 : (((i32)x < (i32)y) ? -1 : 0);
    return ((i32)x < 0) ? -r : r;
}

int gh_fcmp_combined_core(u32 x, u32 y) {
    u32 ex = (x << 1) >> 24;
    u32 ey = (y << 1) >> 24;
    if (ex == 0 || ex == 0xff) x &= 0xff800000u;
    if (ey == 0 || ey == 0xff) y &= 0xff800000u;
    return gh_fcmp_core(x, y);
}

int gh_dcmp_core(u64 x, u64 y) {
    if ((x ^ y) >> 63) {
        if (((x | y) << 1) == 0) return 0;
        return ((i64)x < 0) ? -1 : 1;
    }
    int r = ((i64)x > (i64)y) ? 1 : (((i64)x < (i64)y) ? -1 : 0);
    return ((i64)x < 0) ? -r : r;
}

int gh_dcmp_combined_core(u64 x, u64 y) {
    u32 ex = (u32)(x >> 52) & 0x7ff;
    u32 ey = (u32)(y >> 52) & 0x7ff;
    if (ex == 0 || ex == 0x7ff) x &= 0xfff0000000000000ull;
    if (ey == 0 || ey == 0x7ff) y &= 0xfff0000000000000ull;
    return gh_dcmp_core(x, y);
}

/* Table entries: call the core, set the flags from r0, restore r3 (and return). */
__asm__(
    ".syntax unified\n"
    ".cpu cortex-m0\n"
    ".thumb\n"
    ".pushsection .text.gh_cmp,\"ax\"\n"
    ".macro GH_CMP name, core\n"
    ".global \\name\n"
    ".type \\name,%function\n"
    ".thumb_func\n"
    "\\name:\n"
    "    push {r3, lr}\n"
    "    bl \\core\n"
    "    subs r0, r0, #0\n"
    "    pop {r3, pc}\n"
    ".endm\n"
    "GH_CMP gh_fcmp_fast, gh_fcmp_core\n"
    "GH_CMP gh_fcmp_fast_flags, gh_fcmp_core\n"
    "GH_CMP gh_fcmp_combined, gh_fcmp_combined_core\n"
    "GH_CMP gh_dcmp_fast, gh_dcmp_core\n"
    "GH_CMP gh_dcmp_fast_flags, gh_dcmp_core\n"
    "GH_CMP gh_dcmp_combined, gh_dcmp_combined_core\n"
    ".popsection\n");

/* ---- error helpers of newlib's libm ----
   libm's math_err.o sets errno, which needs static memory (not allowed in the ROM). These
   replace it: the same results (infinity, zero, NaN), no errno. */

double __math_oflow(u32 sign) { return d_from(((u64)(sign ? 0xfff00000u : 0x7ff00000u)) << 32); }
double __math_uflow(u32 sign) { return d_from(((u64)(sign ? 0x80000000u : 0u)) << 32); }
double __math_may_uflow(u32 sign) { return __math_uflow(sign); }
double __math_divzero(u32 sign) { return d_from(((u64)(sign ? 0xfff00000u : 0x7ff00000u)) << 32); }
double __math_invalid(double x) { double y = x - x; return y / y; }
double __math_check_oflow(double y) { return y; }
double __math_check_uflow(double y) { return y; }
float __math_oflowf(u32 sign) { return f_from(sign ? 0xff800000u : 0x7f800000u); }
float __math_uflowf(u32 sign) { return f_from(sign ? 0x80000000u : 0u); }
float __math_may_uflowf(u32 sign) { return __math_uflowf(sign); }
float __math_divzerof(u32 sign) { return f_from(sign ? 0xff800000u : 0x7f800000u); }
float __math_invalidf(float x) { float y = x - x; return y / y; }

/* libgcc's __aeabi_dsub is a second full copy of the addition code; subtraction is addition
   of the negated operand (this definition keeps libgcc's copy out of the ROM). */
double __aeabi_dsub(double a, double b) { return __aeabi_dadd(a, d_from(d_bits(b) ^ 0x8000000000000000ull)); }

/* libgcc's double compares (about 1.1 KB) are replaced by the integer compare above. NaN
   makes every compare false except "unordered". */
static int d_unord(u64 x, u64 y) {
    return (x << 1) > 0xffe0000000000000ull || (y << 1) > 0xffe0000000000000ull;
}
int __aeabi_dcmpun(double a, double b) { return d_unord(d_bits(a), d_bits(b)); }
int __aeabi_dcmpeq(double a, double b) { u64 x = d_bits(a), y = d_bits(b); return !d_unord(x, y) && gh_dcmp_core(x, y) == 0; }
int __aeabi_dcmplt(double a, double b) { u64 x = d_bits(a), y = d_bits(b); return !d_unord(x, y) && gh_dcmp_core(x, y) < 0; }
int __aeabi_dcmple(double a, double b) { u64 x = d_bits(a), y = d_bits(b); return !d_unord(x, y) && gh_dcmp_core(x, y) <= 0; }
int __aeabi_dcmpgt(double a, double b) { u64 x = d_bits(a), y = d_bits(b); return !d_unord(x, y) && gh_dcmp_core(x, y) > 0; }
int __aeabi_dcmpge(double a, double b) { u64 x = d_bits(a), y = d_bits(b); return !d_unord(x, y) && gh_dcmp_core(x, y) >= 0; }
