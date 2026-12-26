import asyncio
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest

from app.services import llm_service as llm


@pytest.mark.parametrize("invalid", [None, "string", "truncated"])
def test_profile_structured_output(invalid):
    profile = dict(facts=[], preferences=["Teal"], people=[], projects=[], topics=[])
    if invalid == "string":
        profile["preferences"] = "Teal"
    choice = SimpleNamespace(
        finish_reason="length" if invalid == "truncated" else "stop",
        message=SimpleNamespace(content=json.dumps(profile)),
    )
    create = AsyncMock(return_value=SimpleNamespace(choices=[choice]))
    with patch.object(llm, "_get_client") as client, patch.object(llm.settings, "fast_llm_model", "openai/gpt-oss-20b"):
        client.return_value.chat.completions.create = create
        extraction = llm.extract_user_persona(["I like teal"], {})
        if invalid:
            with pytest.raises(RuntimeError):
                asyncio.run(extraction)
        else:
            assert asyncio.run(extraction) == profile
    options = create.await_args.kwargs
    assert options["response_format"]["type"] == "json_schema"
    schema = options["response_format"]["json_schema"]
    assert schema["strict"] and not schema["schema"]["additionalProperties"]
    assert set(schema["schema"]["required"]) == set(profile)
    assert options["extra_body"]["reasoning_effort"] == "low"
