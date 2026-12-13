"""OncoPath presentation over the processed patient pathway engines.

This module only groups observed prestation labels for navigation. It never derives
stage, metastasis or resectability from those labels.
"""

from .engine import explore, macro_catalog

__all__ = ["explore", "macro_catalog"]
