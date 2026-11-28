# On macOS, faiss-cpu and torch each bundle their own OpenMP runtime; loading both
# aborts the process ("OMP: Error #15"). Allow the duplicate and load torch first
# so its runtime wins, before any module imports faiss.
import os
import sys

if sys.platform == "darwin":
    os.environ.setdefault("KMP_DUPLICATE_LIB_OK", "TRUE")
    os.environ.setdefault("OMP_NUM_THREADS", "1")

import torch  # noqa: E402,F401  (import order matters, see above)
