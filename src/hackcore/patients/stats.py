"""Estadística de dos grupos independientes, solo con numpy y math (sin scipy).

Regla de elección del método (se aplica a cada variable por separado):

1. Normalidad en cada grupo con la prueba K² de D'Agostino-Pearson (asimetría + curtosis),
   α = 0,05. Requiere n ≥ 20 por grupo; con menos datos no se puede comprobar y se asume
   no normal (decisión conservadora).
2. Si ambos grupos son normales: paramétrica. Media ± DE, t de Welch (no asume varianzas
   iguales), IC 95 % de la diferencia de medias y d de Cohen.
3. Si no: no paramétrica. Mediana [Q1–Q3], U de Mann-Whitney (aproximación normal con
   corrección por empates y por continuidad, igual que `scipy.stats.mannwhitneyu` con
   `method="asymptotic"`), correlación biserial de rangos e IC 95 % bootstrap (percentil,
   semilla fija) de la diferencia de medianas.

Proporciones: χ² con corrección de Yates para tablas 2×2, o exacta de Fisher si alguna
frecuencia esperada es < 5. Diferencia de proporciones con IC 95 % de Newcombe (híbrido de
Wilson, método 10): queda siempre en [-1, 1] y es válido con muestras pequeñas o proporciones
0 y 1 (el de Wald puede salirse del rango).

Comparaciones múltiples: corrección de Holm dentro de cada familia de pruebas.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from typing import Any

import numpy as np

ALPHA = 0.05
MIN_NORMALITY_N = 20
BOOTSTRAP_REPS = 2000
BOOTSTRAP_SEED = 20260


# --------------------------------------------------------------------------- distribuciones


def norm_sf(z: float) -> float:
    """P(Z > z) de la normal estándar."""
    return 0.5 * math.erfc(z / math.sqrt(2.0))


def _betacf(a: float, b: float, x: float) -> float:
    """Fracción continua de la beta incompleta (Lentz modificado, Numerical Recipes)."""
    tiny = 1e-300
    qab, qap, qam = a + b, a + 1.0, a - 1.0
    c, d = 1.0, 1.0 - qab * x / qap
    d = 1.0 / (d if abs(d) > tiny else tiny)
    h = d
    for m in range(1, 400):
        m2 = 2 * m
        aa = m * (b - m) * x / ((qam + m2) * (a + m2))
        d = 1.0 + aa * d
        d = 1.0 / (d if abs(d) > tiny else tiny)
        c = 1.0 + aa / c
        c = c if abs(c) > tiny else tiny
        h *= d * c
        aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2))
        d = 1.0 + aa * d
        d = 1.0 / (d if abs(d) > tiny else tiny)
        c = 1.0 + aa / c
        c = c if abs(c) > tiny else tiny
        delta = d * c
        h *= delta
        if abs(delta - 1.0) < 1e-14:
            break
    return h


def betainc(a: float, b: float, x: float) -> float:
    """Beta incompleta regularizada I_x(a, b)."""
    if x <= 0.0:
        return 0.0
    if x >= 1.0:
        return 1.0
    ln = math.lgamma(a + b) - math.lgamma(a) - math.lgamma(b) + a * math.log(x)
    ln += b * math.log1p(-x)
    front = math.exp(ln)
    if x < (a + 1.0) / (a + b + 2.0):
        return front * _betacf(a, b, x) / a
    return 1.0 - front * _betacf(b, a, 1.0 - x) / b


def t_sf2(t: float, df: float) -> float:
    """P(|T| > |t|) de la t de Student con `df` grados de libertad (bilateral)."""
    if not math.isfinite(t):
        return 0.0
    return betainc(df / 2.0, 0.5, df / (df + t * t))


def t_ppf(q: float, df: float) -> float:
    """Cuantil `q` (0,5 < q < 1) de la t de Student, por bisección sobre la cola bilateral."""
    target = 2.0 * (1.0 - q)
    lo, hi = 0.0, 1.0
    while t_sf2(hi, df) > target:
        hi *= 2.0
    for _ in range(200):
        mid = (lo + hi) / 2.0
        if t_sf2(mid, df) > target:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2.0


# --------------------------------------------------------------------------- descriptivos


def _clean(values: Sequence[float] | np.ndarray) -> np.ndarray:
    arr = np.asarray(values, dtype=float)
    return arr[np.isfinite(arr)]


def normality(values: Sequence[float] | np.ndarray) -> dict[str, Any]:
    """K² de D'Agostino-Pearson (equivale a `scipy.stats.normaltest`)."""
    x = _clean(values)
    n = int(x.size)
    if n < MIN_NORMALITY_N:
        return {
            "test": None,
            "statistic": None,
            "p": None,
            "normal": None,
            "reason": f"n={n} < {MIN_NORMALITY_N}: no se puede comprobar",
        }
    d = x - x.mean()
    m2 = float(np.mean(d**2))
    if m2 <= 0.0:
        return {
            "test": "dagostino_pearson",
            "statistic": None,
            "p": 0.0,
            "normal": False,
            "reason": "valores constantes",
        }
    m3, m4 = float(np.mean(d**3)), float(np.mean(d**4))
    g1, b2 = m3 / m2**1.5, m4 / m2**2

    # Asimetría (D'Agostino, 1970)
    y = g1 * math.sqrt(((n + 1) * (n + 3)) / (6.0 * (n - 2)))
    beta2 = (
        3.0 * (n**2 + 27 * n - 70) * (n + 1) * (n + 3) / ((n - 2.0) * (n + 5) * (n + 7) * (n + 9))
    )
    w2 = -1.0 + math.sqrt(2.0 * (beta2 - 1.0))
    delta = 1.0 / math.sqrt(0.5 * math.log(w2))
    alpha = math.sqrt(2.0 / (w2 - 1.0))
    y = y if y != 0 else 1.0
    zs = delta * math.log(y / alpha + math.sqrt((y / alpha) ** 2 + 1.0))

    # Curtosis (Anscombe y Glynn, 1983)
    e = 3.0 * (n - 1) / (n + 1)
    var_b2 = 24.0 * n * (n - 2) * (n - 3) / ((n + 1) ** 2 * (n + 3) * (n + 5))
    xk = (b2 - e) / math.sqrt(var_b2)
    sb1 = 6.0 * (n * n - 5 * n + 2) / ((n + 7) * (n + 9))
    sb1 *= math.sqrt((6.0 * (n + 3) * (n + 5)) / (n * (n - 2) * (n - 3)))
    a = 6.0 + 8.0 / sb1 * (2.0 / sb1 + math.sqrt(1.0 + 4.0 / sb1**2))
    term1 = 1.0 - 2.0 / (9.0 * a)
    denom = 1.0 + xk * math.sqrt(2.0 / (a - 4.0))
    if denom == 0:
        zk = float("inf")
    else:
        term2 = math.copysign(((1.0 - 2.0 / a) / abs(denom)) ** (1.0 / 3.0), denom)
        zk = (term1 - term2) / math.sqrt(2.0 / (9.0 * a))

    k2 = zs * zs + zk * zk
    p = math.exp(-k2 / 2.0)  # χ² con 2 gl: supervivencia exacta
    return {
        "test": "dagostino_pearson",
        "statistic": k2,
        "p": p,
        "normal": p >= ALPHA,
        "reason": None,
    }


def describe(values: Sequence[float] | np.ndarray) -> dict[str, Any]:
    x = _clean(values)
    if x.size == 0:
        return {
            "n": 0,
            "mean": None,
            "sd": None,
            "median": None,
            "q1": None,
            "q3": None,
            "min": None,
            "max": None,
            "normality": normality(x),
        }
    q1, med, q3 = (float(v) for v in np.percentile(x, [25, 50, 75]))
    return {
        "n": int(x.size),
        "mean": float(x.mean()),
        "sd": float(x.std(ddof=1)) if x.size > 1 else None,
        "median": med,
        "q1": q1,
        "q3": q3,
        "min": float(x.min()),
        "max": float(x.max()),
        "normality": normality(x),
    }


# --------------------------------------------------------------------------- pruebas


def rankdata(x: np.ndarray) -> tuple[np.ndarray, float]:
    """Rangos medios (empates) y Σ(t³ − t) de los grupos empatados."""
    order = np.argsort(x, kind="mergesort")
    xs = x[order]
    ranks = np.empty(x.size, dtype=float)
    ties = 0.0
    i = 0
    n = x.size
    while i < n:
        j = i
        while j + 1 < n and xs[j + 1] == xs[i]:
            j += 1
        ranks[order[i : j + 1]] = (i + j) / 2.0 + 1.0
        t = j - i + 1
        if t > 1:
            ties += t**3 - t
        i = j + 1
    return ranks, ties


def mann_whitney(x: np.ndarray, y: np.ndarray) -> dict[str, float]:
    n1, n2 = x.size, y.size
    ranks, ties = rankdata(np.concatenate([x, y]))
    u1 = float(ranks[:n1].sum() - n1 * (n1 + 1) / 2.0)
    n = n1 + n2
    mu = n1 * n2 / 2.0
    sigma = math.sqrt(n1 * n2 / 12.0 * ((n + 1) - ties / (n * (n - 1))))
    u = max(u1, n1 * n2 - u1)
    if sigma == 0:
        p, z = 1.0, 0.0
    else:
        z = (u - mu - 0.5) / sigma
        p = min(1.0, 2.0 * norm_sf(z))
    return {
        "u": u1,
        "z": z if u1 >= mu else -z,
        "p": p,
        "rank_biserial": 2.0 * u1 / (n1 * n2) - 1.0,
        "prob_superiority": u1 / (n1 * n2),
    }


def welch(x: np.ndarray, y: np.ndarray) -> dict[str, float]:
    n1, n2 = x.size, y.size
    m1, m2 = float(x.mean()), float(y.mean())
    v1, v2 = float(x.var(ddof=1)), float(y.var(ddof=1))
    se = math.sqrt(v1 / n1 + v2 / n2)
    df = (v1 / n1 + v2 / n2) ** 2 / ((v1 / n1) ** 2 / (n1 - 1) + (v2 / n2) ** 2 / (n2 - 1))
    t = (m1 - m2) / se if se > 0 else 0.0
    tcrit = t_ppf(0.975, df)
    pooled = math.sqrt(((n1 - 1) * v1 + (n2 - 1) * v2) / (n1 + n2 - 2))
    return {
        "t": t,
        "df": df,
        "p": t_sf2(t, df),
        "diff": m1 - m2,
        "ci_low": m1 - m2 - tcrit * se,
        "ci_high": m1 - m2 + tcrit * se,
        "cohen_d": (m1 - m2) / pooled if pooled > 0 else 0.0,
    }


def bootstrap_median_diff(x: np.ndarray, y: np.ndarray) -> tuple[float, float]:
    rng = np.random.default_rng(BOOTSTRAP_SEED)
    bx = np.median(rng.choice(x, (BOOTSTRAP_REPS, x.size), replace=True), axis=1)
    by = np.median(rng.choice(y, (BOOTSTRAP_REPS, y.size), replace=True), axis=1)
    low, high = np.percentile(bx - by, [2.5, 97.5])
    return float(low), float(high)


def compare(
    x_values: Sequence[float] | np.ndarray, y_values: Sequence[float] | np.ndarray
) -> dict[str, Any]:
    """Compara dos grupos independientes eligiendo el método según la normalidad."""
    x, y = _clean(x_values), _clean(y_values)
    nx, ny = normality(x), normality(y)
    out: dict[str, Any] = {"n": [int(x.size), int(y.size)], "normality": [nx, ny], "p_holm": None}
    if x.size < 2 or y.size < 2:
        out.update(
            method=None,
            parametric=None,
            statistic=None,
            p=None,
            effect=None,
            diff=None,
            reason="Menos de 2 observaciones en algún grupo.",
        )
        return out
    if nx["normal"] is True and ny["normal"] is True:
        w = welch(x, y)
        out.update(
            method="welch_t",
            parametric=True,
            statistic=w["t"],
            df=w["df"],
            p=w["p"],
            effect={"name": "d de Cohen", "value": w["cohen_d"]},
            diff={
                "name": "diferencia de medias",
                "value": w["diff"],
                "ci_low": w["ci_low"],
                "ci_high": w["ci_high"],
            },
            reason="Ambos grupos normales (D'Agostino-Pearson p ≥ 0,05): t de Welch.",
        )
        return out
    mw = mann_whitney(x, y)
    low, high = bootstrap_median_diff(x, y)
    why = (
        "Alguno no es normal (D'Agostino-Pearson p < 0,05)"
        if (nx["normal"] is False or ny["normal"] is False)
        else f"Normalidad no comprobable (n < {MIN_NORMALITY_N})"
    )
    out.update(
        method="mann_whitney_u",
        parametric=False,
        statistic=mw["u"],
        z=mw["z"],
        p=mw["p"],
        effect={"name": "correlación biserial de rangos", "value": mw["rank_biserial"]},
        diff={
            "name": "diferencia de medianas",
            "value": float(np.median(x) - np.median(y)),
            "ci_low": low,
            "ci_high": high,
        },
        reason=f"{why}: U de Mann-Whitney.",
    )
    return out


def _fisher_two_sided(a: int, b: int, c: int, d: int) -> float:
    r1, r2, c1 = a + b, c + d, a + c
    n = r1 + r2

    def lp(k: int) -> float:
        return (
            math.lgamma(r1 + 1)
            - math.lgamma(k + 1)
            - math.lgamma(r1 - k + 1)
            + math.lgamma(r2 + 1)
            - math.lgamma(c1 - k + 1)
            - math.lgamma(r2 - c1 + k + 1)
            - (math.lgamma(n + 1) - math.lgamma(c1 + 1) - math.lgamma(n - c1 + 1))
        )

    lo, hi = max(0, c1 - r2), min(r1, c1)
    observed = lp(a)
    total = sum(math.exp(lp(k)) for k in range(lo, hi + 1) if lp(k) <= observed + 1e-7)
    return min(1.0, total)


_Z95 = 1.959963984540054


def wilson_interval(k: int, n: int, z: float = _Z95) -> tuple[float, float]:
    """IC de Wilson de una proporción k/n (n > 0); siempre dentro de [0, 1]."""
    p = k / n
    denom = 1.0 + z * z / n
    centre = (p + z * z / (2.0 * n)) / denom
    half = z * math.sqrt(p * (1.0 - p) / n + z * z / (4.0 * n * n)) / denom
    return max(0.0, centre - half), min(1.0, centre + half)


def newcombe_diff_ci(k1: int, n1: int, k2: int, n2: int, z: float = _Z95) -> tuple[float, float]:
    """IC 95 % de p1 - p2 por el método híbrido de Newcombe (Wilson), dentro de [-1, 1]."""
    p1, p2 = k1 / n1, k2 / n2
    l1, u1 = wilson_interval(k1, n1, z)
    l2, u2 = wilson_interval(k2, n2, z)
    diff = p1 - p2
    low = diff - math.sqrt((p1 - l1) ** 2 + (u2 - p2) ** 2)
    high = diff + math.sqrt((u1 - p1) ** 2 + (p2 - l2) ** 2)
    return max(-1.0, low), min(1.0, high)


def compare_proportions(k1: int, n1: int, k2: int, n2: int) -> dict[str, Any]:
    """Proporción de pacientes que alcanzan un paso en cada grupo."""
    if n1 == 0 or n2 == 0:
        return {
            "method": None,
            "statistic": None,
            "p": None,
            "p_holm": None,
            "diff": None,
            "ci_low": None,
            "ci_high": None,
        }
    if not (0 <= k1 <= n1 and 0 <= k2 <= n2):
        raise ValueError("k debe estar entre 0 y n en cada grupo")
    p1, p2 = k1 / n1, k2 / n2
    ci_low, ci_high = newcombe_diff_ci(k1, n1, k2, n2)
    a, b, c, d = k1, n1 - k1, k2, n2 - k2
    n = n1 + n2
    col1, col2 = a + c, b + d
    expected = [n1 * col1 / n, n1 * col2 / n, n2 * col1 / n, n2 * col2 / n]
    if col1 == 0 or col2 == 0:
        method, stat, p = "chi2_yates", 0.0, 1.0
    elif min(expected) < 5:
        method, stat, p = "fisher_exact", None, _fisher_two_sided(a, b, c, d)
    else:
        num = max(0.0, abs(a * d - b * c) - n / 2.0)
        stat = n * num * num / (n1 * n2 * col1 * col2)
        method, p = "chi2_yates", math.erfc(math.sqrt(stat / 2.0))
    return {
        "method": method,
        "statistic": stat,
        "p": p,
        "p_holm": None,
        "diff": p1 - p2,
        "ci_low": ci_low,
        "ci_high": ci_high,
    }


def holm(tests: Sequence[dict[str, Any]]) -> None:
    """Rellena `p_holm` (Holm-Bonferroni) en las pruebas de una familia, in situ."""
    valid = [t for t in tests if t.get("p") is not None]
    m = len(valid)
    running = 0.0
    for i, t in enumerate(sorted(valid, key=lambda t: t["p"])):
        running = max(running, min(1.0, (m - i) * t["p"]))
        t["p_holm"] = running
