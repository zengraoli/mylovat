import json

import httpx
import pytest

from app import image_pricing
from app.config import Config
from app.image_models import (
    DEFAULT_MODEL,
    IMAGE_MODELS,
    SIZE_PROFILES,
    default_image_settings,
    get_default_model,
    normalize_image_settings,
    parse_size,
    placeholder_dimensions,
    size_for_legacy_ratio,
    validate_complexity,
    validate_quality,
    validate_size,
)
from app.image_pricing import estimate_image_cost, output_tokens, public_usage
from app.openai_client import OpenAIClient
from app.progress import estimate_seconds, progress_at


def test_model_kv_is_exact_and_environment_default_is_safe(monkeypatch):
    assert set(IMAGE_MODELS) == {
        "gpt-image-2.6-sunburst", "gpt-image-2.6-flare",
        "gpt-image-2.5-sunburst", "gpt-image-2.5-flare", "gpt-image-2",
    }
    assert DEFAULT_MODEL == "gpt-image-2.6-sunburst"
    assert IMAGE_MODELS["gpt-image-2"]["status"] == "deprecated"
    assert IMAGE_MODELS["gpt-image-2"]["transparent_preview"] is True
    monkeypatch.setattr(Config, "OPENAI_IMAGE_MODEL", "not-a-real-model")
    assert get_default_model() == DEFAULT_MODEL
    monkeypatch.setattr(Config, "OPENAI_IMAGE_MODEL", "gpt-image-2.5-flare")
    assert get_default_model() == "gpt-image-2.5-flare"


def test_quality_capabilities():
    for model in ("gpt-image-2.6-sunburst", "gpt-image-2.6-flare", "gpt-image-2.5-sunburst", "gpt-image-2.5-flare"):
        for quality in ("auto", "low", "medium", "high", "xhigh", "max"):
            assert validate_quality(model, quality) == quality
    for quality in ("auto", "low", "medium", "high"):
        assert validate_quality("gpt-image-2", quality) == quality
    for quality in ("xhigh", "max"):
        with pytest.raises(ValueError, match="不支持"):
            validate_quality("gpt-image-2", quality)


@pytest.mark.parametrize("operation,expected", [
    ("generate", "high"), ("agent_generate", "high"), ("quick", "low"),
    ("expand", "low"), ("remove_bg", "low"), ("erase", "low"), ("enhance_model", "low"),
])
def test_complexity_operation_defaults(operation, expected):
    assert validate_complexity("gpt-image-2.6-flare", None, operation) == expected
    assert validate_complexity("gpt-image-2.6-flare", "medium", operation) == "medium"
    assert validate_complexity("gpt-image-2.5-flare", None, operation) is None
    assert validate_complexity("gpt-image-2", None, operation) is None


@pytest.mark.parametrize("model", ["gpt-image-2.5-flare", "gpt-image-2"])
def test_complexity_rejected_for_models_without_support(model):
    with pytest.raises(ValueError, match="不支持复杂度"):
        validate_complexity(model, "low", "generate")


def test_complexity_rejects_auto_and_unknown_operation():
    with pytest.raises(ValueError):
        validate_complexity("gpt-image-2.6-flare", "auto", "generate")
    with pytest.raises(ValueError):
        validate_complexity("gpt-image-2.6-flare", None, "unknown")


@pytest.mark.parametrize("ratio,size", [
    (ratio, size)
    for ratio, sizes in SIZE_PROFILES["flexible_v1"]["ratios"].items()
    for size in sizes
])
def test_all_21_presets_are_valid(ratio, size):
    normalized = validate_size(DEFAULT_MODEL, size)
    assert normalized["size"] == size
    assert normalized["ratio"] == ratio
    assert placeholder_dimensions(size) == parse_size(size)


def test_auto_and_custom_size():
    assert validate_size(DEFAULT_MODEL, "auto") == {
        "size": "auto", "width": None, "height": None, "ratio": "auto", "experimental": False,
    }
    assert validate_size(DEFAULT_MODEL, "1536x864")["ratio"] == "16:9"
    assert placeholder_dimensions("auto") == (1024, 1024)
    assert size_for_legacy_ratio(DEFAULT_MODEL, "3:2") == "1536x1024"
    assert size_for_legacy_ratio(DEFAULT_MODEL, "auto") == "auto"


@pytest.mark.parametrize("size", [
    None, True, False, 1024, 1024.0, "1024", "1024X1024", " 1024x1024", "1024x1024 ",
    "1e3x1024", "1024.0x1024", "-1024x1024", "1024x1024x1", "",
])
def test_size_rejects_ambiguous_formats(size):
    with pytest.raises(ValueError):
        validate_size(DEFAULT_MODEL, size)


@pytest.mark.parametrize("size,message", [
    ("1000x1000", "16"),
    ("768x768", "655,360"),
    ("2896x2896", "8,294,400"),
    ("4096x1024", "3840"),
    ("3072x1008", "1:3"),
])
def test_size_constraints_have_specific_chinese_errors(size, message):
    with pytest.raises(ValueError, match=message):
        validate_size(DEFAULT_MODEL, size)


def test_size_precedes_ratio_and_experimental_is_display_only():
    normalized = normalize_image_settings(DEFAULT_MODEL, {"size": "1536x864", "ratio": "1:1", "quality": "low"})
    assert normalized["size"] == "1536x864" and normalized["ratio"] == "16:9"
    assert validate_size("gpt-image-2.5-flare", "3840x2160")["experimental"] is True
    assert validate_size("gpt-image-2.6-flare", "3840x2160")["experimental"] is False


@pytest.mark.parametrize("model,expected", [
    ("gpt-image-2", 180),
    ("gpt-image-2.5-sunburst", 180),
    ("gpt-image-2.5-flare", 180),
    ("gpt-image-2.6-sunburst", 756),
    ("gpt-image-2.6-flare", 756),
])
def test_official_calculator_896_low_examples(model, expected):
    assert output_tokens(model, "low", "896x896") == expected


def test_official_calculator_1024_example_and_decimal_cost():
    assert output_tokens("gpt-image-2.6-flare", "low", "1024x1024") == 824
    result = estimate_image_cost("gpt-image-2.6-flare", "low", "896x896", "low", 2)
    assert result["min"] == result["max"] == "0.04536"
    assert result["output_tokens_min"] == result["output_tokens_max"] == 1512


def test_auto_quality_is_range_auto_size_is_not_estimable_and_missing_price(monkeypatch):
    result = estimate_image_cost(DEFAULT_MODEL, "auto", "1024x1024", "high", 1)
    assert result["estimable"] is True and result["min"] < result["max"]
    missing_size = estimate_image_cost(DEFAULT_MODEL, "low", "auto", "low", 1)
    assert missing_size["estimable"] is False and "min" not in missing_size
    monkeypatch.setattr(image_pricing, "_model_family", lambda model: None)
    missing_price = estimate_image_cost(DEFAULT_MODEL, "low", "1024x1024", "low", 1)
    assert missing_price["estimable"] is False and "min" not in missing_price


def test_usage_is_sanitized():
    assert public_usage(None) is None
    assert public_usage({"input_tokens": 1, "output_tokens": 2, "total_tokens": 3, "junk": 4}) == {
        "input_tokens": 1, "output_tokens": 2, "total_tokens": 3,
    }
    assert public_usage({"input_tokens": True}) is None


def _request_client(handler, model):
    client = OpenAIClient(api_key="test", proxy=None, image_model=model)
    client._client.close()
    client._client = httpx.Client(transport=httpx.MockTransport(handler), trust_env=False)
    return client


def test_openai_generation_and_edit_send_or_omit_complexity(tmp_path):
    requests = []

    def handler(request):
        requests.append(request)
        return httpx.Response(200, json={"data": []})

    source = tmp_path / "source.png"
    source.write_bytes(b"fake")
    client = _request_client(handler, "gpt-image-2.6-flare")
    client.generate_images("p", "1024x1024", "low", 1, complexity="low")
    client.edit_images("p", [source], "1024x1024", "high", complexity="medium")
    body = json.loads(requests[0].content)
    assert body["model"] == "gpt-image-2.6-flare" and body["complexity"] == "low"
    assert b'name="complexity"\r\n\r\nmedium' in requests[1].content

    client = _request_client(handler, "gpt-image-2.5-flare")
    client.generate_images("p", "1024x1024", "low", 1)
    assert "complexity" not in json.loads(requests[2].content)


def test_new_quality_progress_is_finite_and_capped():
    assert estimate_seconds(1024, 1024, "xhigh", model=DEFAULT_MODEL) == 46
    assert estimate_seconds(1024, 1024, "max", model=DEFAULT_MODEL) == 62
    assert progress_at({
        "status": "running", "started_at": "2026-01-01T00:00:00+00:00", "estimated_seconds": 1,
    })["progress"] <= 99


def test_default_settings_are_normalized():
    assert default_image_settings() == {
        "model": DEFAULT_MODEL, "quality": "auto", "ratio": "1:1", "size": "1024x1024", "complexity": "high",
    }
