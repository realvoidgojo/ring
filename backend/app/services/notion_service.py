import logging
import httpx
from typing import Any, List, Dict
from app.core.config import settings

logger = logging.getLogger(__name__)

class NotionService:
    def __init__(self, user_id: str = None, api_key: str = None):
        if api_key:
            self.api_key = api_key
        elif user_id:
            from app.services.supabase_service import SupabaseService
            token_data = SupabaseService.get_notion_token(user_id)
            if token_data and "access_token" in token_data:
                self.api_key = token_data["access_token"]
            else:
                self.api_key = None
        else:
            self.api_key = settings.notion_api_key

        self.base_url = "https://api.notion.com/v1"
        self.headers = {
            "Authorization": f"Bearer {self.api_key}" if self.api_key else "",
            "Content-Type": "application/json",
            "Notion-Version": "2022-06-28"
        }

    def _request(self, method: str, endpoint: str, **kwargs) -> Dict[str, Any]:
        if not self.api_key:
            raise Exception("Notion API key not configured")
        
        try:
            with httpx.Client(base_url=self.base_url, headers=self.headers, timeout=10) as client:
                logger.info(f"Notion API Request: {method} {endpoint} - Body: {kwargs.get('json')}")
                response = client.request(method, endpoint, **kwargs)
                
                if not response.is_success:
                    logger.error(f"Notion API Error: {response.status_code} - {response.text}")
                    raise Exception(f"Notion API error: {response.status_code}")
                
                res_data = response.json()
                logger.debug(f"Notion API Response: {res_data}")
                return res_data
        except httpx.HTTPError as e:
            logger.error(f"Notion HTTP Error: {str(e)}")
            raise Exception("Failed to communicate with Notion")
        except Exception as e:
            logger.error(f"Unexpected error in NotionService: {str(e)}")
            raise e

    def search_pages(self, query: str = None) -> List[Dict[str, Any]]:
        body = {"filter": {"value": "page", "property": "object"}}
        if query:
            body["query"] = query
        data = self._request("POST", "/search", json=body)
        return data.get("results", [])

    def get_page(self, page_id: str) -> Dict[str, Any]:
        return self._request("GET", f"/pages/{page_id}")
        
    def get_blocks(self, block_id: str) -> List[Dict[str, Any]]:
        data = self._request("GET", f"/blocks/{block_id}/children")
        return data.get("results", [])

    def create_page(self, parent_page_id: str, title: str, content: str) -> Dict[str, Any]:
        body = {
            "parent": { "page_id": parent_page_id },
            "properties": {
                "title": {
                    "title": [
                        { "text": { "content": title } }
                    ]
                }
            },
            "children": [
                {
                    "object": "block",
                    "type": "paragraph",
                    "paragraph": {
                        "rich_text": [
                            {
                                "type": "text",
                                "text": { "content": content }
                            }
                        ]
                    }
                }
            ]
        }
        return self._request("POST", "/pages", json=body)

    def update_page(self, page_id: str, title: str) -> Dict[str, Any]:
        logger.info(f"Updating Notion page {page_id} title to: '{title}'")
        body = {
            "properties": {
                "title": {
                    "title": [
                        { "text": { "content": title } }
                    ]
                }
            }
        }
        return self._request("PATCH", f"/pages/{page_id}", json=body)

    def append_blocks(self, page_id: str, content: str) -> Dict[str, Any]:
        body = {
            "children": [
                {
                    "object": "block",
                    "type": "paragraph",
                    "paragraph": {
                        "rich_text": [
                            {
                                "type": "text",
                                "text": { "content": content }
                            }
                        ]
                    }
                }
            ]
        }
        return self._request("PATCH", f"/blocks/{page_id}/children", json=body)
        
    def delete_page(self, page_id: str) -> Dict[str, Any]:
        body = {"archived": True}
        return self._request("PATCH", f"/pages/{page_id}", json=body)
        
    def extract_text_from_blocks(self, blocks: List[Dict[str, Any]]) -> str:
        text = ""
        for block in blocks:
            b_type = block.get("type")
            if b_type and b_type in block:
                rich_text = block[b_type].get("rich_text", [])
                for rt in rich_text:
                    text += rt.get("plain_text", "")
            text += "\n"
        return text.strip()

    def remove_blocks_by_text(self, page_id: str, text: str) -> int:
        blocks = self.get_blocks(page_id)
        deleted_count = 0
        for block in blocks:
            b_type = block.get("type")
            if b_type and b_type in block:
                rich_text = block[b_type].get("rich_text", [])
                block_text = "".join(rt.get("plain_text", "") for rt in rich_text)
                if text.lower() in block_text.lower():
                    self._request("DELETE", f"/blocks/{block['id']}")
                    deleted_count += 1
        return deleted_count
