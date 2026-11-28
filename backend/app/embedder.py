"""Sentence-Transformers wrapper (lazy-loaded singleton)."""
import threading

import numpy as np

from .config import DEVICE, EMBEDDING_MODEL


def realign_parameters(model) -> None:
    """
    Copy every parameter/buffer into freshly allocated memory.

    Some checkpoints load (via safetensors mmap) at addresses that aren't even
    float-aligned; Apple's Accelerate BLAS then silently returns NaN from matmuls.
    Cloning guarantees aligned storage. Cheap for small models.
    """
    import torch

    with torch.no_grad():
        for p in model.parameters():
            p.data = p.data.clone()
        for module in model.modules():
            for name, buf in list(module._buffers.items()):
                if buf is not None:
                    module._buffers[name] = buf.clone()


class Embedder:
    def __init__(self, model_name: str = EMBEDDING_MODEL):
        self.model_name = model_name
        self._model = None
        self._lock = threading.Lock()

    @property
    def model(self):
        if self._model is None:
            with self._lock:
                if self._model is None:
                    from sentence_transformers import SentenceTransformer

                    model = SentenceTransformer(self.model_name, device=DEVICE)
                    realign_parameters(model)
                    self._model = model
        return self._model

    @property
    def dim(self) -> int:
        m = self.model
        get_dim = getattr(m, "get_embedding_dimension", None) or m.get_sentence_embedding_dimension
        return int(get_dim())

    def encode(self, texts: list[str], batch_size: int = 64) -> np.ndarray:
        if not texts:
            return np.zeros((0, self.dim), dtype="float32")
        vecs = self.model.encode(
            texts,
            batch_size=batch_size,
            normalize_embeddings=True,  # cosine similarity == inner product
            convert_to_numpy=True,
            show_progress_bar=False,
        )
        return np.asarray(vecs, dtype="float32")


_embedder: Embedder | None = None


def get_embedder() -> Embedder:
    global _embedder
    if _embedder is None:
        _embedder = Embedder()
    return _embedder
