from fastapi import APIRouter, HTTPException, Request
from typing import Any, Dict
import json
import logging

from app.core.config import settings
from app.services.notion_service import NotionService
from app.services.llm_service import _get_client as get_llm_client

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/vapi")

@router.post("/notion_webhook")
async def vapi_notion_webhook(request: Request) -> Any:
    """
    Webhook endpoint specifically for Vapi to perform Notion CRUD operations.
    Vapi will call this endpoint when a Server Tool is triggered.
    """
    payload = await request.json()
    logger.debug(f"Received Vapi webhook payload")
    
    # Vapi sends message.type == "tool-calls"
    message = payload.get("message", {})
    if message.get("type") != "tool-calls":
        return {"results": []}
    
    # Extract user_id from various possible locations in the Vapi payload
    # 1. Direct message level
    variable_values = message.get("variableValues", {})
    user_id = variable_values.get("user_id")
    
    # 2. Inside message.metadata
    if not user_id:
        user_id = message.get("metadata", {}).get("user_id")
        
    # 3. Inside call.assistantOverrides
    if not user_id:
        call = message.get("call", {})
        overrides = call.get("assistantOverrides", {})
        variable_values = overrides.get("variableValues", {})
        user_id = variable_values.get("user_id")
        if not user_id:
            user_id = overrides.get("metadata", {}).get("user_id")

    # 4. Inside call.assistant
    if not user_id:
        assistant = call.get("assistant", {})
        variable_values = assistant.get("variableValues", {})
        user_id = variable_values.get("user_id")
        
    logger.info(f"Vapi Webhook: Resolved user_id='{user_id}' from variableValues keys={list(variable_values.keys()) if variable_values else []}")

    if not user_id:
        logger.error("user_id not found in Vapi webhook payload")
        # For security, require user_id
        return {"results": [{"toolCallId": tc.get("toolCall", {}).get("id"), "error": "user_id missing in variableValues"} for tc in message.get("toolWithToolCallList", [])]}
    
    results = []
    
    tool_calls = message.get("toolWithToolCallList", [])
    for tc in tool_calls:
        tool_call_obj = tc.get("toolCall", {})
        tool_call_id = tool_call_obj.get("id")
        function_info = tool_call_obj.get("function", {})
        name = function_info.get("name")
        arguments = function_info.get("arguments", {})
        
        if isinstance(arguments, str):
            try:
                arguments = json.loads(arguments)
            except:
                pass
        
        try:
            service = NotionService(user_id=str(user_id))
            result_str = ""
            
            if name == "summarize_notion_note":
                note_id = arguments.get("note_id")
                blocks = service.get_blocks(note_id)
                content = service.extract_text_from_blocks(blocks)
                
                if not content.strip():
                    result_str = "The note appears to be empty."
                else:
                    llm = get_llm_client()
                    prompt = f"Summarize note in MAX 3 sentences for voice response. Concise core value only:\n\n{content}"
                    response = await llm.chat.completions.create(
                        model=settings.fast_llm_model,
                        messages=[{"role": "user", "content": prompt}],
                        temperature=0.1,
                        max_tokens=150
                    )
                    result_str = response.choices[0].message.content.strip()
                
            elif name == "read_notion_note":
                note_id = arguments.get("note_id")
                page = service.get_page(note_id)
                blocks = service.get_blocks(note_id)
                content = service.extract_text_from_blocks(blocks)
                props = page.get("properties", {})
                title_prop = props.get("title", {})
                title_array = title_prop.get("title", [])
                title = title_array[0]["plain_text"] if title_array else "Untitled"
                
                result_str = f"FULL CONTENT OF NOTE '{title}' (ID: {note_id}):\n\n{content}"
                
            elif name == "update_notion_note":
                note_id = arguments.get("note_id")
                title = arguments.get("title")
                append_content = arguments.get("append_content")
                remove_content = arguments.get("remove_content")
                
                if title:
                    service.update_page(note_id, title)
                if append_content:
                    service.append_blocks(note_id, append_content)
                if remove_content:
                    service.remove_blocks_by_text(note_id, remove_content)
                
                result_str = json.dumps({"ok": True, "status": "Successfully updated note."})
                
            elif name == "create_notion_note":
                parent_id = arguments.get("parent_id")
                title = arguments.get("title", "New Note")
                content = arguments.get("content", "")
                res = service.create_page(parent_id, title, content)
                result_str = json.dumps({"ok": True, "id": res.get("id")})
                
            elif name == "delete_notion_note":
                note_id = arguments.get("note_id")
                service.delete_page(note_id)
                result_str = json.dumps({"ok": True, "status": "Successfully deleted note."})
                
            else:
                result_str = json.dumps({"ok": False, "error": f"Unknown tool: {name}"})

            results.append({
                "toolCallId": tool_call_id,
                "result": result_str
            })
            
        except Exception as e:
            logger.error(f"Error executing Vapi tool {name}: {e}")
            results.append({
                "toolCallId": tool_call_id,
                "result": json.dumps({"ok": False, "error": str(e)})
            })

    # Vapi documentation suggests 201 for tool results
    from fastapi import Response
    import json
    
    return Response(
        status_code=201,
        content=json.dumps({"results": results}),
        media_type="application/json"
    )
