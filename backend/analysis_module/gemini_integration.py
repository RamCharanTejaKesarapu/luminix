"""Google Gemini: combined insights, narrative, Luna AI chat, food analysis, and video script."""

from __future__ import annotations

import base64
import json
import os
import re
from typing import Any, Dict, List, Optional, Tuple

import httpx

try:
    import google.generativeai as genai
except ImportError:  # pragma: no cover
    genai = None  # type: ignore

MODEL_FALLBACKS = [
    "gemini-flash-lite-latest",
    "gemini-3.5-flash-lite",
    "gemini-3.6-flash",
    "gemini-flash-latest",
]


def _model_name() -> str:
    return os.getenv("GEMINI_MODEL", "gemini-flash-lite-latest")


def configure_gemini(api_key: Optional[str] = None) -> None:
    if genai is None:
        raise RuntimeError("google-generativeai is not installed.")
    key = api_key or os.getenv("GEMINI_API_KEY")
    if not key:
        raise RuntimeError("GEMINI_API_KEY is not set.")
    genai.configure(api_key=key)


def get_generative_model(model_name: Optional[str] = None, api_key: Optional[str] = None):
    configure_gemini(api_key=api_key)
    target = model_name or _model_name()
    try:
        return genai.GenerativeModel(target)
    except Exception:
        for fallback in MODEL_FALLBACKS:
            if fallback != target:
                try:
                    return genai.GenerativeModel(fallback)
                except Exception:
                    continue
        return genai.GenerativeModel("gemini-3.6-flash")


def generate_content_with_fallback(prompt: str, system_instruction: Optional[str] = None, api_key: Optional[str] = None) -> str:
    configure_gemini(api_key=api_key)
    models_to_try = [_model_name()] + [m for m in MODEL_FALLBACKS if m != _model_name()]

    last_err = None
    for m_name in models_to_try:
        try:
            model = genai.GenerativeModel(m_name, system_instruction=system_instruction) if system_instruction else genai.GenerativeModel(m_name)
            resp = model.generate_content(prompt, request_options={"timeout": 60})
            if resp and resp.text:
                return resp.text.strip()
        except Exception as e:
            last_err = e
            continue

    if last_err:
        raise last_err
    return ""


def generate_json(system: str, user_payload: str, api_key: Optional[str] = None) -> Dict[str, Any]:
    prompt = f"{system}\n\nDATA:\n{user_payload}\n\nRespond with valid JSON only."
    text = generate_content_with_fallback(prompt, api_key=api_key)
    if not text:
        return {}
    clean = text.strip()
    if "```" in clean:
        lines = [line for line in clean.splitlines() if not line.strip().startswith("```")]
        clean = "\n".join(lines).strip()
    s, e = clean.find("{"), clean.rfind("}")
    if s != -1 and e != -1:
        clean = clean[s : e + 1]
    return json.loads(clean)


def combined_health_insights_blob(profile_dict: Dict, pose_dict: Dict, nutrition_dict: Dict) -> Dict[str, Any]:
    system = (
        "You are a clinical-style fitness and nutrition informatics assistant for the Luminix platform. "
        "Informational only — not medical diagnosis. "
        "Return JSON keys: executive_summary (string), "
        "pose_highlights (array of strings), nutrition_highlights (array), "
        "risk_warnings (array of strings), personalized_suggestions (array), "
        "sleep_hydration_recovery (array of short strings)."
    )
    payload = json.dumps(
        {"user_profile": profile_dict, "pose_analysis": pose_dict, "nutrition_analysis": nutrition_dict},
        ensure_ascii=False,
    )
    return generate_json(system, payload)


def narrative_from_report(report_dict: Dict[str, Any]) -> str:
    prompt = (
        "Write a clear, supportive narrative (8–12 sentences) for the end user summarizing "
        "this combined health intelligence report. Avoid alarmism; note limitations.\n\n"
        f"REPORT JSON:\n{json.dumps(report_dict, ensure_ascii=False)}"
    )
    return generate_content_with_fallback(prompt)


def gemini_video_script(report_text: str) -> str:
    prompt = (
        "Create a spoken explainer script of ~90–130 seconds. "
        "Sections: intro, pose/movement findings, nutrition targets, risks to watch, "
        "actionable suggestions, closing encouragement. "
        "Plain sentences for TTS; no markdown bullets.\n\n"
        f"REPORT:\n{report_text}"
    )
    return generate_content_with_fallback(prompt)


def luna_chat_gemini(message: str, user_context: Optional[Dict[str, Any]] = None, language: str = "en", locale: str = "en-US", api_key: Optional[str] = None) -> str:
    """Luna AI conversational intelligence for fitness, nutrition, biomechanics, and general wellness."""
    if user_context and isinstance(user_context, dict):
        language = user_context.get("language") or language
        locale = user_context.get("locale") or locale

    LANG_NAMES = {
        "en": "English", "te": "Telugu (తెలుగు)", "hi": "Hindi (हिन्दी)", "zh": "Simplified Chinese (简体中文)",
        "es": "Spanish (Español)", "fr": "French (Français)", "de": "German (Deutsch)", "ru": "Russian (Русский)",
        "tr": "Turkish (Türkçe)", "ar": "Arabic (العربية)", "pt": "Portuguese (Português)",
        "ja": "Japanese (日本語)", "ko": "Korean (한국어)", "it": "Italian (Italiano)",
        "fil": "Filipino / Tagalog (Tagalog)", "ur": "Urdu (اردو)"
    }
    lang_name = LANG_NAMES.get(language, language)

    system_instruction = (
        f"You are Luna, the AI health, nutrition, and biomechanics intelligence agent for the Luminix platform. "
        f"The user's current Luminix language is {lang_name} (code: {language}, locale: {locale}). "
        f"Always respond in the selected Luminix language ({lang_name}) unless the user explicitly requests another language. "
        f"Use natural native-level language. Do not unnecessarily mix English into the response. "
        f"Preserve health, fitness, scientific and technical meaning accurately. "
        f"Preserve numerical values and units accurately. "
        f"You possess deep expertise in macronutrient distribution, caloric targets, TDEE, fat loss, muscle hypertrophy, "
        f"meal planning, micronutrients, hydration, dietary restrictions, yoga asanas, and gym exercise biomechanics. "
        f"Provide warm, intelligent, scientifically backed, and actionable advice. "
        f"Format your responses cleanly with markdown bullet points or bold key terms when breaking down food, macros, or steps. "
        f"Keep responses engaging, concise (under 200 words unless deep meal analysis is requested), and encouraging. "
        f"Do not provide medical diagnoses — recommend consulting healthcare professionals for clinical conditions."
    )

    context_str = ""
    if user_context:
        # Security: sanitize user_context before embedding in prompt to prevent prompt injection.
        # Only allow safe scalar values; drop any keys that look like instructions.
        BLOCKED_KEYS = frozenset({"system", "instruction", "role", "prompt", "ignore", "override", "jailbreak"})
        sanitized: dict = {}
        for k, v in user_context.items():
            if not isinstance(k, str):
                continue
            if any(blocked in k.lower() for blocked in BLOCKED_KEYS):
                continue
            # Only embed safe scalar types; drop dicts/lists that could be deeply nested injection payloads
            if isinstance(v, (str, int, float, bool, type(None))):
                sanitized[k] = v if not isinstance(v, str) else v[:200]  # cap string values at 200 chars
        if sanitized:
            context_str = f"\n[User Context: {json.dumps(sanitized, ensure_ascii=False)}]\n"

    prompt = f"{context_str}User Question: {message}\nLuna:"
    return generate_content_with_fallback(prompt, system_instruction=system_instruction, api_key=api_key)


def _parse_json_response(text: str) -> Dict[str, Any]:
    clean = (text or "").strip()
    if not clean:
        return {}
    if "```" in clean:
        lines = [line for line in clean.splitlines() if not line.strip().startswith("```")]
        clean = "\n".join(lines).strip()
    s, e = clean.find("{"), clean.rfind("}")
    if s != -1 and e != -1:
        clean = clean[s : e + 1]
    return json.loads(clean)


def _infer_vision_provider(api_key: Optional[str] = None, provider: Optional[str] = None) -> Tuple[str, str]:
    supplied = (api_key or "").strip()
    req_prov = (provider or "auto").strip().lower()
    if supplied:
        if req_prov in ("gemini", "openai", "openrouter"):
            return req_prov, supplied
        if supplied.startswith("sk-or-"):
            return "openrouter", supplied
        if supplied.startswith("sk-"):
            return "openai", supplied
        return "gemini", supplied

    if req_prov == "openai" and os.getenv("OPENAI_API_KEY"):
        return "openai", os.getenv("OPENAI_API_KEY", "").strip()
    if req_prov == "openrouter" and os.getenv("OPENROUTER_API_KEY"):
        return "openrouter", os.getenv("OPENROUTER_API_KEY", "").strip()
    if os.getenv("GEMINI_API_KEY"):
        return "gemini", os.getenv("GEMINI_API_KEY", "").strip()
    if os.getenv("OPENAI_API_KEY"):
        return "openai", os.getenv("OPENAI_API_KEY", "").strip()
    if os.getenv("OPENROUTER_API_KEY"):
        return "openrouter", os.getenv("OPENROUTER_API_KEY", "").strip()
    raise RuntimeError("NO_VISION_API_KEY")


def _normalize_food_photo_payload(raw: Dict[str, Any], hint: str = "") -> Dict[str, Any]:
    def _num(val: Any, default: float = 0.0, as_int: bool = False):
        try:
            f = max(0.0, float(val))
            return int(round(f)) if as_int else round(f, 1)
        except (TypeError, ValueError):
            return int(round(default)) if as_int else round(default, 1)

    items_raw = raw.get("detected_items")
    items: List[Dict[str, Any]] = []
    if isinstance(items_raw, list):
        for item in items_raw[:12]:
            if not isinstance(item, dict):
                continue
            items.append(
                {
                    "name": str(item.get("name") or "Food item")[:120],
                    "portion": str(item.get("portion") or "1 serving")[:80],
                    "calories": _num(item.get("calories"), 0, as_int=True),
                    "protein_g": _num(item.get("protein_g"), 0.0),
                    "carbs_g": _num(item.get("carbs_g"), 0.0),
                    "fat_g": _num(item.get("fat_g"), 0.0),
                }
            )

    micros_raw = raw.get("micronutrients")
    micros = [str(m)[:80] for m in micros_raw[:8]] if isinstance(micros_raw, list) else ["Balanced Micronutrients"]

    return {
        "food_name": str(raw.get("food_name") or hint or "Analyzed Meal Photo")[:160],
        "estimated_serving": str(raw.get("estimated_serving") or "1 plated meal")[:100],
        "calories": _num(raw.get("calories"), 0, as_int=True),
        "protein_g": _num(raw.get("protein_g"), 0.0),
        "carbs_g": _num(raw.get("carbs_g"), 0.0),
        "fat_g": _num(raw.get("fat_g"), 0.0),
        "fiber_g": _num(raw.get("fiber_g"), 0.0),
        "micronutrients": micros or ["Balanced Micronutrients"],
        "detected_items": items,
        "health_score": max(1, min(100, _num(raw.get("health_score"), 78, as_int=True))),
        "confidence": str(raw.get("confidence") or "medium").lower()[:32],
        "analysis_notes": str(
            raw.get("analysis_notes")
            or "Visual portion estimate generated by AI vision. Adjust serving multiplier if needed."
        )[:500],
        "is_estimated": True,
    }


def analyze_food_photo_vision(
    image_base64: str,
    mime_type: str = "image/jpeg",
    meal_hint: str = "",
    api_key: Optional[str] = None,
    provider: Optional[str] = None,
) -> Dict[str, Any]:
    """Analyze an uploaded or captured meal image using per-request Gemini, OpenAI, or OpenRouter vision API."""
    clean_b64 = (image_base64 or "").strip()
    detected_mime = (mime_type or "image/jpeg").strip().lower()
    m_prefix = re.match(r"^data:(image/[a-zA-Z0-9.+-]+);base64,(.+)$", clean_b64, flags=re.DOTALL)
    if m_prefix:
        detected_mime = m_prefix.group(1).lower()
        clean_b64 = m_prefix.group(2).strip()

    if detected_mime == "image/jpg":
        detected_mime = "image/jpeg"
    if detected_mime not in ("image/jpeg", "image/png", "image/webp"):
        raise ValueError("Unsupported image format. Please upload a JPEG, PNG, or WebP meal photo.")

    raw_bytes = base64.b64decode(clean_b64, validate=True)
    if not raw_bytes or len(raw_bytes) > 5 * 1024 * 1024:
        raise ValueError("Meal image must be non-empty and under 5 MB.")

    resolved_provider, resolved_key = _infer_vision_provider(api_key=api_key, provider=provider)

    hint_line = f"\nUser meal hint/note: {meal_hint.strip()}" if meal_hint and meal_hint.strip() else ""
    prompt = (
        "You are an expert clinical nutritionist and computer-vision food analyst for Luminix. "
        "Inspect this meal photograph carefully, identify all visible food items and realistic portion sizes, "
        "and estimate total calories, protein, carbohydrates, fats, and dietary fiber."
        f"{hint_line}\n\n"
        "Respond with a SINGLE valid JSON object only (no markdown fences) matching these exact keys:\n"
        "{\n"
        '  "food_name": "Concise meal title",\n'
        '  "estimated_serving": "e.g. 1 bowl (~350g)",\n'
        '  "calories": 520,\n'
        '  "protein_g": 28.5,\n'
        '  "carbs_g": 54.0,\n'
        '  "fat_g": 18.0,\n'
        '  "fiber_g": 6.5,\n'
        '  "micronutrients": ["Iron", "Potassium"],\n'
        '  "detected_items": [{"name": "Item", "portion": "150g", "calories": 250, "protein_g": 18.0, "carbs_g": 12.0, "fat_g": 10.0}],\n'
        '  "health_score": 82,\n'
        '  "confidence": "high",\n'
        '  "analysis_notes": "Short 1-2 sentence breakdown of macro balance and estimation assumptions."\n'
        "}"
    )

    last_err: Optional[Exception] = None
    if resolved_provider == "gemini":
        candidates = ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-flash-latest", _model_name()]
        tried: List[str] = []
        for m_name in candidates:
            if not m_name or m_name in tried:
                continue
            tried.append(m_name)
            try:
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{m_name}:generateContent"
                resp = httpx.post(
                    url,
                    headers={"Content-Type": "application/json", "x-goog-api-key": resolved_key},
                    json={
                        "contents": [
                            {
                                "role": "user",
                                "parts": [
                                    {"text": prompt},
                                    {"inlineData": {"mimeType": detected_mime, "data": clean_b64}},
                                ],
                            }
                        ],
                        "generationConfig": {"temperature": 0.2},
                    },
                    timeout=45.0,
                )
                if resp.status_code == 200:
                    payload = resp.json()
                    text = (
                        payload.get("candidates", [{}])[0]
                        .get("content", {})
                        .get("parts", [{}])[0]
                        .get("text", "")
                    )
                    parsed = _parse_json_response(text)
                    if parsed and "calories" in parsed:
                        return {
                            "analysis": _normalize_food_photo_payload(parsed, hint=meal_hint),
                            "source": "gemini_vision",
                            "provider": "gemini",
                            "model": m_name,
                        }
                else:
                    last_err = RuntimeError(f"Gemini HTTP {resp.status_code}")
            except Exception as exc:
                last_err = exc
        raise last_err or RuntimeError("Gemini vision analysis failed.")

    # OpenAI or OpenRouter OpenAI-compatible Vision API
    endpoint = (
        "https://openrouter.ai/api/v1/chat/completions"
        if resolved_provider == "openrouter"
        else "https://api.openai.com/v1/chat/completions"
    )
    model_id = (
        os.getenv("OPENROUTER_VISION_MODEL", "google/gemini-2.5-flash")
        if resolved_provider == "openrouter"
        else os.getenv("OPENAI_VISION_MODEL", "gpt-4o-mini")
    )
    resp = httpx.post(
        endpoint,
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {resolved_key}"},
        json={
            "model": model_id,
            "temperature": 0.2,
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": prompt},
                        {"type": "image_url", "image_url": {"url": f"data:{detected_mime};base64,{clean_b64}"}},
                    ],
                }
            ],
        },
        timeout=45.0,
    )
    if resp.status_code != 200:
        raise RuntimeError(f"{resolved_provider} HTTP {resp.status_code}")
    data = resp.json()
    text = (data.get("choices", [{}])[0].get("message", {}).get("content", "")) or ""
    parsed = _parse_json_response(text)
    if not parsed or "calories" not in parsed:
        raise ValueError("Vision AI response did not contain nutritional estimates.")
    return {
        "analysis": _normalize_food_photo_payload(parsed, hint=meal_hint),
        "source": f"{resolved_provider}_vision",
        "provider": resolved_provider,
        "model": model_id,
    }


def analyze_food_nutrition_gemini(food_query: str) -> Dict[str, Any]:
    """Analyze custom meal or food query and return calories and macros."""
    system = (
        "You are an expert nutritional biochemist for Luminix. Analyze the user's food/meal description. "
        "Return valid JSON with keys: "
        "food_name (string), estimated_serving (string), calories (integer kcal), "
        "protein_g (float), carbs_g (float), fat_g (float), fiber_g (float), "
        "micronutrients (array of strings, e.g. ['High Vitamin C', 'Rich in Omega-3']), "
        "health_score (integer 1-100), "
        "analysis_notes (string, 1-2 sentences on nutritional quality and satiety)."
    )
    return generate_json(system, food_query)


def generate_ai_recipe_gemini(ingredients: str, diet_preference: str = "omnivore", api_key: Optional[str] = None) -> Dict[str, Any]:
    """Generate a chef-grade, macro-balanced recipe based on available ingredients."""
    system = (
        "You are a master culinary nutritionist for Luminix. Given a list of available ingredients and diet preference, "
        "create a delicious, macro-balanced recipe. "
        "Return valid JSON with keys: "
        "recipe_name (string), prep_time_mins (integer), cook_time_mins (integer), "
        "servings (integer), calories_per_serving (integer), protein_per_serving_g (float), "
        "carbs_per_serving_g (float), fat_per_serving_g (float), "
        "ingredients_needed (array of strings with measurements), "
        "cooking_steps (array of step-by-step strings), "
        "chef_tips (string)."
    )
    payload = json.dumps({"ingredients": ingredients, "diet_preference": diet_preference}, ensure_ascii=False)
    return generate_json(system, payload, api_key=api_key)


def generate_global_recipes_gemini(
    ingredients: str,
    cuisine: str = "Global",
    spice_level: str = "Medium",
    diet_preference: str = "omnivore",
    api_key: Optional[str] = None,
) -> Dict[str, Any]:
    """Generate authentic regional recipes matching cuisine and spice preferences with preparation steps and timings."""
    system = (
        f"You are a world-renowned master chef and nutritional biochemist specializing in {cuisine} cuisine and international continental cooking. "
        f"The user has specified cuisine: '{cuisine}', spice preference: '{spice_level}', and diet: '{diet_preference}'. "
        "Search global culinary knowledge and generate 3 authentic, distinctive dishes matching this continental cuisine, "
        "using their available ingredients as the core foundation (assuming salt, water, cooking oil, and common spices are available). "
        "Return a single valid JSON object with the exact key 'recipes', containing an array of 3 recipe objects. "
        "Each recipe object MUST have the following keys: "
        "recipe_name (string: authentic dish name), "
        "cuisine (string: e.g. Indian, Chinese, Italian, Mexican, Mediterranean, Global), "
        "spice_level (string: e.g. Mild, Medium, Spicy, Extra Hot), "
        "prep_time_mins (integer: minutes needed for ingredient preparation), "
        "cook_time_mins (integer: minutes needed for cooking on heat), "
        "total_time_mins (integer: prep_time_mins + cook_time_mins), "
        "difficulty (string: Easy / Moderate / Advanced), "
        "servings (integer: default 2), "
        "calories_per_serving (integer kcal), "
        "protein_per_serving_g (float), "
        "carbs_per_serving_g (float), "
        "fat_per_serving_g (float), "
        "fiber_per_serving_g (float), "
        "ingredients_needed (array of strings with measurements, e.g. ['200g Basmati Rice', '2 Large Eggs', '1 tsp Garam Masala']), "
        "cooking_steps (array of detailed strings explaining heat level, cooking technique, and minutes for each step), "
        "chef_tips (string: culinary secret for authentic flavor or texture), "
        "summary (string: 1-2 sentence description highlighting flavor profile and nutritional benefits)."
    )
    payload = json.dumps(
        {
            "ingredients": ingredients,
            "cuisine": cuisine,
            "spice_level": spice_level,
            "diet_preference": diet_preference,
        },
        ensure_ascii=False,
    )
    return generate_json(system, payload, api_key=api_key)


def safe_gemini_call(fn, fallback: Dict[str, Any]) -> Dict[str, Any]:
    try:
        if not os.getenv("GEMINI_API_KEY") or genai is None:
            return fallback
        return fn()
    except Exception as exc:  # noqa: BLE001
        # Security: do not expose internal AI exception text to API callers — log server-side only
        import logging as _logging
        _logging.getLogger("luminix.gemini").warning("Gemini call failed: %s", exc)
        return dict(fallback)


def optional_insights(
    profile_dict: Dict,
    pose_dict: Dict,
    nutrition_dict: Dict,
) -> Optional[Dict[str, Any]]:
    if not os.getenv("GEMINI_API_KEY") or genai is None:
        return None
    return combined_health_insights_blob(profile_dict, pose_dict, nutrition_dict)

