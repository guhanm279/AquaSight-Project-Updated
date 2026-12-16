import base64
import json
import os
import sys
from io import BytesIO
from pathlib import Path

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")

MODEL_PATH = Path(__file__).resolve().parent / "model" / "aquasight_flood_model.keras"
LABELS_PATH = Path(__file__).resolve().parent / "labels.json"
INPUT_SIZE = (224, 224)


def emit(value):
    sys.stdout.write(json.dumps(value, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def load_model():
    import numpy as np
    import tensorflow as tf
    from PIL import Image, ImageOps

    labels = json.loads(LABELS_PATH.read_text(encoding="utf-8"))
    positive_class = labels.get("positive_class", "Flood") if isinstance(labels, dict) else "Flood"
    model = tf.keras.models.load_model(MODEL_PATH, compile=False)
    return model, positive_class, np, Image, ImageOps


try:
    model, positive_class, np, Image, ImageOps = load_model()
except Exception as exc:
    emit({"type": "ready", "ok": False, "error": f"Model initialization failed ({type(exc).__name__})."})
    raise SystemExit(1)

emit({"type": "ready", "ok": True})

for line in sys.stdin:
    request = None
    try:
        request = json.loads(line)
        image_bytes = base64.b64decode(request["image"], validate=True)
        with Image.open(BytesIO(image_bytes)) as source:
            image = ImageOps.exif_transpose(source).convert("RGB")
            resampling = getattr(Image, "Resampling", Image).BILINEAR
            image = image.resize(INPUT_SIZE, resampling)
            pixels = np.asarray(image, dtype="float32")

        probability = float(np.ravel(model.predict(np.expand_dims(pixels, 0), verbose=0))[0])
        normalized_positive = str(positive_class).lower().replace("-", "").replace("_", "")
        if normalized_positive != "flood":
            probability = 1.0 - probability
        if not 0.0 <= probability <= 1.0:
            raise ValueError("Model returned a probability outside [0, 1].")

        label = "Flood" if probability >= 0.5 else "Non-Flood"
        confidence = probability if label == "Flood" else 1.0 - probability
        emit({
            "id": request["id"],
            "label": label,
            "confidence": confidence,
            "flood_probability": probability,
        })
    except Exception as exc:
        emit({
            "id": request.get("id") if isinstance(request, dict) else None,
            "error": f"Model inference failed ({type(exc).__name__}).",
        })
