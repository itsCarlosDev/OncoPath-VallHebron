"""Fixed questions and tool schemas allowed outside the local assistant."""

from hackcore.ai.provider import ToolSpec

DEMO_TOOL = "clinical_most_frequent"
DEMO_QUESTIONS = {
    "Ejemplo sintético: ¿qué secuencia de prestaciones aparece más veces?": DEMO_TOOL,
    "Ejemplo sintético: ¿qué secuencias distintas siguió la cohorte?": "clinical_variants",
}
DEMO_SPECS = [
    ToolSpec(
        DEMO_TOOL,
        "Una única secuencia observada: la que más pacientes siguieron.",
        {"type": "object", "properties": {}, "additionalProperties": False},
    ),
    ToolSpec(
        "clinical_variants",
        "Lista de secuencias observadas distintas, ordenadas por frecuencia.",
        {"type": "object", "properties": {}, "additionalProperties": False},
    ),
]
