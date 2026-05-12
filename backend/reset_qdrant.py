import sys
import os

# Add the current directory to sys.path to allow importing from app
sys.path.append(os.getcwd())

from app.services.qdrant_service import _get_client, ensure_collections
from app.core.config import settings
from qdrant_client.http import exceptions

def reset_qdrant():
    print("Resetting Qdrant collections...")
    client = _get_client()
    
    collections = [
        settings.qdrant_conversations_collection,
        settings.qdrant_user_profiles_collection,
        "ring_memory"
    ]
    
    for collection in collections:
        try:
            print(f"Deleting collection: {collection}")
            client.delete_collection(collection)
        except Exception as e:
            print(f"Could not delete {collection}: {e}")
            
    print("Re-creating collections...")
    ensure_collections()
    
    # Verification
    for collection in collections:
        try:
            info = client.get_collection(collection)
            print(f"Collection {collection} now has {info.points_count} points.")
        except Exception as e:
            print(f"Could not verify {collection}: {e}")
            
    print("Qdrant reset successful!")

if __name__ == "__main__":
    reset_qdrant()
