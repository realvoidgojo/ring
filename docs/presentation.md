# **Ring — RAG Architecture & Retrieval System**

Technical Architecture Document · Retrieval-Augmented Generation · Backend Engineering

## **1. Executive Summary**

Ring implements a Retrieval-Augmented Generation (RAG) architecture designed to provide document-grounded responses, personalized conversation memory, and context-aware external actions.

The system operates through two independent retrieval pipelines:

- **Document RAG:** Retrieves information from user-selected Google Drive documents to generate grounded responses with verifiable citations.
- **Memory RAG:** Retrieves relevant information from historical conversations and structured personal memory to provide personalized responses.

Both pipelines share the same embedding infrastructure but maintain separate storage, retrieval logic, access controls, and contextual boundaries.

## **2. Technology Stack**

| Component             | Technology                |
| --------------------- | ------------------------- |
| Backend               | Python                    |
| Database              | PostgreSQL                |
| Vector database       | pgvector                  |
| Embedding model       | `gemini-embedding-001`    |
| Embedding dimensions  | 768                       |
| LLM provider          | Groq                      |
| LLM configuration     | Reasoning and fast models |
| Text chunking         | LangChain                 |
| Tokenization          | Tiktoken (`cl100k_base`)  |
| PDF extraction        | PyPDF                     |
| Document integration  | Google Drive API          |
| Similarity metric     | Cosine similarity         |
| Response streaming    | Server-Sent Events (SSE)  |
| Content deduplication | SHA-256                   |

## **3. High-Level System Architecture**

\#chatgpt-mermaid-\_r_2d7\_{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;fill:rgb(255, 255, 255);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\_r_2d7\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2d7\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2d7\_ .error-icon{fill:rgba(255, 255, 255, 0.03137254901960784);}#chatgpt-mermaid-\_r_2d7\_ .error-text{fill:rgb(255, 255, 255);stroke:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2d7\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\_r_2d7\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\_r_2d7\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\_r_2d7\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\_r_2d7\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\_r_2d7\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\_r_2d7\_ .marker{fill:rgba(255, 255, 255, 0.4980392156862745);stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2d7\_ .marker.cross{stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2d7\_ svg{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;}#chatgpt-mermaid-\_r_2d7\_ p{margin:0;}#chatgpt-mermaid-\_r_2d7\_ .label{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2d7\_ .cluster-label text{fill:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2d7\_ .cluster-label span{color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2d7\_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-\_r_2d7\_ .label text,#chatgpt-mermaid-\_r_2d7\_ span{fill:rgb(255, 255, 255);color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2d7\_ .node rect,#chatgpt-mermaid-\_r_2d7\_ .node circle,#chatgpt-mermaid-\_r_2d7\_ .node ellipse,#chatgpt-mermaid-\_r_2d7\_ .node polygon,#chatgpt-mermaid-\_r_2d7\_ .node path{fill:rgb(26, 40, 62);stroke:rgb(31, 78, 148);stroke-width:1px;}#chatgpt-mermaid-\_r_2d7\_ .rough-node .label text,#chatgpt-mermaid-\_r_2d7\_ .node .label text,#chatgpt-mermaid-\_r_2d7\_ .image-shape .label,#chatgpt-mermaid-\_r_2d7\_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-\_r_2d7\_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-\_r_2d7\_ .rough-node .label,#chatgpt-mermaid-\_r_2d7\_ .node .label,#chatgpt-mermaid-\_r_2d7\_ .image-shape .label,#chatgpt-mermaid-\_r_2d7\_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-\_r_2d7\_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-\_r_2d7\_ .root .anchor path{fill:rgba(255, 255, 255, 0.4980392156862745)!important;stroke-width:0;stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2d7\_ .arrowheadPath{fill:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2d7\_ .edgePath .path{stroke:rgba(255, 255, 255, 0.4980392156862745);stroke-width:1px;}#chatgpt-mermaid-\_r_2d7\_ .flowchart-link{stroke:rgba(255, 255, 255, 0.4980392156862745);fill:none;}#chatgpt-mermaid-\_r_2d7\_ .edgeLabel{background-color:rgba(24, 24, 25, 1);text-align:center;}#chatgpt-mermaid-\_r_2d7\_ .edgeLabel p{background-color:rgba(24, 24, 25, 1);}#chatgpt-mermaid-\_r_2d7\_ .edgeLabel rect{opacity:0.5;background-color:rgba(24, 24, 25, 1);fill:rgba(24, 24, 25, 1);}#chatgpt-mermaid-\_r_2d7\_ .labelBkg{background-color:rgba(24, 24, 25, 0.5);}#chatgpt-mermaid-\_r_2d7\_ .cluster rect{fill:rgba(255, 255, 255, 0.03137254901960784);stroke:rgba(255, 255, 255, 0.082);stroke-width:1px;}#chatgpt-mermaid-\_r_2d7\_ .cluster text{fill:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2d7\_ .cluster span{color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2d7\_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:12px;background:rgba(255, 255, 255, 0.03137254901960784);border:1px solid rgba(255, 255, 255, 0.082);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-\_r_2d7\_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2d7\_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-\_r_2d7\_ .icon-shape,#chatgpt-mermaid-\_r_2d7\_ .image-shape{background-color:rgba(24, 24, 25, 1);text-align:center;}#chatgpt-mermaid-\_r_2d7\_ .icon-shape p,#chatgpt-mermaid-\_r_2d7\_ .image-shape p{background-color:rgba(24, 24, 25, 1);padding:2px;}#chatgpt-mermaid-\_r_2d7\_ .icon-shape .label rect,#chatgpt-mermaid-\_r_2d7\_ .image-shape .label rect{opacity:0.5;background-color:rgba(24, 24, 25, 1);fill:rgba(24, 24, 25, 1);}#chatgpt-mermaid-\_r_2d7\_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-\_r_2d7\_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-\_r_2d7\_ .node .neo-node{stroke:rgb(31, 78, 148);}#chatgpt-mermaid-\_r_2d7\_ [data-look="neo"].node rect,#chatgpt-mermaid-\_r_2d7\_ [data-look="neo"].cluster rect,#chatgpt-mermaid-\_r_2d7\_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-\_r_2d7\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2d7\_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\_r_2d7\_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-\_r_2d7\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\_r_2d7\_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2d7\_ [data-look="neo"].node .neo-line path{stroke:rgb(31, 78, 148);filter:none;}#chatgpt-mermaid-\_r_2d7\_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-\_r_2d7\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2d7\_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\_r_2d7\_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-\_r_2d7\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2d7\_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\_r_2d7\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2d7\_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(153, 206, 255);}#chatgpt-mermaid-\_r_2d7\_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(153, 206, 255);}#chatgpt-mermaid-\_r_2d7\_ .node tspan[font-weight="normal"],#chatgpt-mermaid-\_r_2d7\_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-\_r_2d7\_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(0, 14, 26);stroke:rgb(26, 62, 95);stroke-width:1px;}#chatgpt-mermaid-\_r_2d7\_ .node rect,#chatgpt-mermaid-\_r_2d7\_ .node circle,#chatgpt-mermaid-\_r_2d7\_ .node ellipse,#chatgpt-mermaid-\_r_2d7\_ .node polygon,#chatgpt-mermaid-\_r_2d7\_ .node path{fill:rgb(0, 40, 77);stroke:rgba(255, 255, 255, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_2d7\_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-\_r_2d7\_ .mermaid-decision .label-container{fill:rgb(0, 14, 26);stroke:rgb(26, 62, 95);stroke-dasharray:2,2;}#chatgpt-mermaid-\_r_2d7\_ .edgePaths .flowchart-link{stroke:rgba(255, 255, 255, 0.498);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-\_r_2d7\_ .marker{fill:rgba(255, 255, 255, 0.498);stroke:rgba(255, 255, 255, 0.498);}#chatgpt-mermaid-\_r_2d7\_ :root{--mermaid-font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;}User InterfaceAssistant APIActive Action?Action State ManagerSources Enabled?Document RAGMemory RAGDrive ChunksMemory VectorsMemory ProfilesPostgreSQL + pgvectorContext AssemblyGroq LLMResponse GenerationAnswer / Citations / ActionYesNoYesNo

Figure 1 — Logical architecture of Ring's assistant and retrieval pipelines.

### **3.1 Retrieval pipeline comparison**

| Capability         | Document RAG                                | Memory RAG                     |
| ------------------ | ------------------------------------------- | ------------------------------ |
| Knowledge source   | Google Drive files                          | Conversation history           |
| Vector storage     | `drive_chunks`                              | `memory_vectors`               |
| Metadata storage   | `drive_documents`                           | `memory_profiles`              |
| Activation         | User-selected sources                       | Automatic contextual retrieval |
| Citations          | Document-level and page-level               | Not specified                  |
| Retrieval strategy | Semantic and whole-document                 | Semantic and keyword fallback  |
| Primary objective  | Factual grounding                           | Personalization                |
| Isolation          | User, conversation, connection and document | Authenticated user             |
| Data lifecycle     | Connection and attachment dependent         | Persistent personal memory     |

## **4. Google Drive Document RAG**

The Document RAG pipeline enables users to interact with selected Google Drive documents through natural language while maintaining source attribution, access control, and document freshness.

### **4.1 Supported document formats**

| Format      | Extraction mechanism                |
| ----------- | ----------------------------------- |
| Google Docs | Export as `text/plain`              |
| PDF         | Page-by-page extraction using PyPDF |
| Plain text  | UTF-8-SIG decoding                  |

Encrypted PDFs, scanned PDFs without extractable text, unsupported formats, and inaccessible documents are rejected.

### **4.2 Document ingestion pipeline**

\#chatgpt-mermaid-\_r_2de\_{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;fill:rgb(255, 255, 255);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\_r_2de\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2de\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2de\_ .error-icon{fill:rgba(255, 255, 255, 0.03137254901960784);}#chatgpt-mermaid-\_r_2de\_ .error-text{fill:rgb(255, 255, 255);stroke:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2de\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\_r_2de\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\_r_2de\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\_r_2de\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\_r_2de\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\_r_2de\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\_r_2de\_ .marker{fill:rgba(255, 255, 255, 0.4980392156862745);stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2de\_ .marker.cross{stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2de\_ svg{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;}#chatgpt-mermaid-\_r_2de\_ p{margin:0;}#chatgpt-mermaid-\_r_2de\_ .label{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2de\_ .cluster-label text{fill:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2de\_ .cluster-label span{color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2de\_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-\_r_2de\_ .label text,#chatgpt-mermaid-\_r_2de\_ span{fill:rgb(255, 255, 255);color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2de\_ .node rect,#chatgpt-mermaid-\_r_2de\_ .node circle,#chatgpt-mermaid-\_r_2de\_ .node ellipse,#chatgpt-mermaid-\_r_2de\_ .node polygon,#chatgpt-mermaid-\_r_2de\_ .node path{fill:rgb(26, 40, 62);stroke:rgb(31, 78, 148);stroke-width:1px;}#chatgpt-mermaid-\_r_2de\_ .rough-node .label text,#chatgpt-mermaid-\_r_2de\_ .node .label text,#chatgpt-mermaid-\_r_2de\_ .image-shape .label,#chatgpt-mermaid-\_r_2de\_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-\_r_2de\_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-\_r_2de\_ .rough-node .label,#chatgpt-mermaid-\_r_2de\_ .node .label,#chatgpt-mermaid-\_r_2de\_ .image-shape .label,#chatgpt-mermaid-\_r_2de\_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-\_r_2de\_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-\_r_2de\_ .root .anchor path{fill:rgba(255, 255, 255, 0.4980392156862745)!important;stroke-width:0;stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2de\_ .arrowheadPath{fill:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2de\_ .edgePath .path{stroke:rgba(255, 255, 255, 0.4980392156862745);stroke-width:1px;}#chatgpt-mermaid-\_r_2de\_ .flowchart-link{stroke:rgba(255, 255, 255, 0.4980392156862745);fill:none;}#chatgpt-mermaid-\_r_2de\_ .edgeLabel{background-color:rgba(24, 24, 25, 1);text-align:center;}#chatgpt-mermaid-\_r_2de\_ .edgeLabel p{background-color:rgba(24, 24, 25, 1);}#chatgpt-mermaid-\_r_2de\_ .edgeLabel rect{opacity:0.5;background-color:rgba(24, 24, 25, 1);fill:rgba(24, 24, 25, 1);}#chatgpt-mermaid-\_r_2de\_ .labelBkg{background-color:rgba(24, 24, 25, 0.5);}#chatgpt-mermaid-\_r_2de\_ .cluster rect{fill:rgba(255, 255, 255, 0.03137254901960784);stroke:rgba(255, 255, 255, 0.082);stroke-width:1px;}#chatgpt-mermaid-\_r_2de\_ .cluster text{fill:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2de\_ .cluster span{color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2de\_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:12px;background:rgba(255, 255, 255, 0.03137254901960784);border:1px solid rgba(255, 255, 255, 0.082);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-\_r_2de\_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2de\_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-\_r_2de\_ .icon-shape,#chatgpt-mermaid-\_r_2de\_ .image-shape{background-color:rgba(24, 24, 25, 1);text-align:center;}#chatgpt-mermaid-\_r_2de\_ .icon-shape p,#chatgpt-mermaid-\_r_2de\_ .image-shape p{background-color:rgba(24, 24, 25, 1);padding:2px;}#chatgpt-mermaid-\_r_2de\_ .icon-shape .label rect,#chatgpt-mermaid-\_r_2de\_ .image-shape .label rect{opacity:0.5;background-color:rgba(24, 24, 25, 1);fill:rgba(24, 24, 25, 1);}#chatgpt-mermaid-\_r_2de\_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-\_r_2de\_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-\_r_2de\_ .node .neo-node{stroke:rgb(31, 78, 148);}#chatgpt-mermaid-\_r_2de\_ [data-look="neo"].node rect,#chatgpt-mermaid-\_r_2de\_ [data-look="neo"].cluster rect,#chatgpt-mermaid-\_r_2de\_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-\_r_2de\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2de\_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\_r_2de\_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-\_r_2de\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\_r_2de\_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2de\_ [data-look="neo"].node .neo-line path{stroke:rgb(31, 78, 148);filter:none;}#chatgpt-mermaid-\_r_2de\_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-\_r_2de\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2de\_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\_r_2de\_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-\_r_2de\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2de\_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\_r_2de\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2de\_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(153, 206, 255);}#chatgpt-mermaid-\_r_2de\_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(153, 206, 255);}#chatgpt-mermaid-\_r_2de\_ .node tspan[font-weight="normal"],#chatgpt-mermaid-\_r_2de\_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-\_r_2de\_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(0, 14, 26);stroke:rgb(26, 62, 95);stroke-width:1px;}#chatgpt-mermaid-\_r_2de\_ .node rect,#chatgpt-mermaid-\_r_2de\_ .node circle,#chatgpt-mermaid-\_r_2de\_ .node ellipse,#chatgpt-mermaid-\_r_2de\_ .node polygon,#chatgpt-mermaid-\_r_2de\_ .node path{fill:rgb(0, 40, 77);stroke:rgba(255, 255, 255, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_2de\_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-\_r_2de\_ .mermaid-decision .label-container{fill:rgb(0, 14, 26);stroke:rgb(26, 62, 95);stroke-dasharray:2,2;}#chatgpt-mermaid-\_r_2de\_ .edgePaths .flowchart-link{stroke:rgba(255, 255, 255, 0.498);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-\_r_2de\_ .marker{fill:rgba(255, 255, 255, 0.498);stroke:rgba(255, 255, 255, 0.498);}#chatgpt-mermaid-\_r_2de\_ :root{--mermaid-font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;}Select Google Drive FileValidate OAuth GrantVerify File PermissionsAcquire Indexing SlotExtract Document TextValidate Resource LimitsGenerate SHA-256 HashContent Changed?Reuse Existing IndexSplit Text into ChunksGemini Embedding Model768-Dimensional VectorsAtomic Database TransactionDrive ChunksDocument ReadyNoYes

Figure 2 — Document ingestion, embedding and indexing lifecycle.

### **4.3 Access and concurrency control**

Before indexing a document, Ring validates the user's active Google Drive connection and file-level permissions.

The indexing service enforces concurrency and execution limits to prevent excessive resource consumption.

| Configuration                     | Value         |
| --------------------------------- | ------------- |
| Concurrent indexing operations    | 2 per process |
| Indexing deadline                 | 90 seconds    |
| Maximum document size             | 5 MiB         |
| Maximum PDF pages                 | 50            |
| Maximum characters per page       | 250,000       |
| Maximum document tokens           | 24,000        |
| Maximum chunks per document       | 64            |
| Maximum attached sources per chat | 20            |

When indexing capacity is exhausted, the service returns HTTP `429`.

Database-level indexing claims are maintained through `index_attempt` and `index_started_at`.

### **4.4 Text extraction and chunking**

Ring extracts the full textual content of supported documents while preserving available structural metadata, including physical PDF page numbers and headings.

The extracted text is processed using LangChain's `RecursiveCharacterTextSplitter`.

Chunk size

# **800**

Tokens per chunk

Chunk overlap

# **100**

Tokens between chunks

Overlapping chunks preserve contextual continuity across document boundaries.

### **4.5 Content deduplication**

Ring generates a SHA-256 content hash using extracted page and text pairs.

When a document is refreshed:

- Unchanged content reuses existing embeddings.
- Modified content triggers chunk regeneration and re-embedding.
- Updated chunks atomically replace the previous index.

This reduces unnecessary embedding requests, database operations, and processing overhead.

### **4.6 Vector embedding and storage**

Each document chunk is converted into a 768-dimensional vector using Google's Gemini embedding model.

\\[ E:\text{Text}\rightarrow\mathbb{R}^{768} \\]

The generated embeddings are stored in PostgreSQL using the pgvector data type.

```
embedding vector(768)
```

Document chunks are published through an atomic database transaction. The transaction validates the active Google Drive connection before marking the document as ready.

This prevents revoked or disconnected integrations from publishing stale document indexes.

## **5. Document Retrieval Architecture**

Ring implements two retrieval strategies based on the user's query intent.

### **5.1 Targeted semantic retrieval**

Targeted retrieval is used for specific questions, factual lookups, and document-related follow-ups.

\#chatgpt-mermaid-\_r_2dv\_{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;fill:rgb(255, 255, 255);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\_r_2dv\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2dv\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2dv\_ .error-icon{fill:rgba(255, 255, 255, 0.03137254901960784);}#chatgpt-mermaid-\_r_2dv\_ .error-text{fill:rgb(255, 255, 255);stroke:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2dv\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\_r_2dv\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\_r_2dv\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\_r_2dv\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\_r_2dv\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\_r_2dv\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\_r_2dv\_ .marker{fill:rgba(255, 255, 255, 0.4980392156862745);stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2dv\_ .marker.cross{stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2dv\_ svg{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;}#chatgpt-mermaid-\_r_2dv\_ p{margin:0;}#chatgpt-mermaid-\_r_2dv\_ .label{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2dv\_ .cluster-label text{fill:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2dv\_ .cluster-label span{color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2dv\_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-\_r_2dv\_ .label text,#chatgpt-mermaid-\_r_2dv\_ span{fill:rgb(255, 255, 255);color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2dv\_ .node rect,#chatgpt-mermaid-\_r_2dv\_ .node circle,#chatgpt-mermaid-\_r_2dv\_ .node ellipse,#chatgpt-mermaid-\_r_2dv\_ .node polygon,#chatgpt-mermaid-\_r_2dv\_ .node path{fill:rgb(26, 40, 62);stroke:rgb(31, 78, 148);stroke-width:1px;}#chatgpt-mermaid-\_r_2dv\_ .rough-node .label text,#chatgpt-mermaid-\_r_2dv\_ .node .label text,#chatgpt-mermaid-\_r_2dv\_ .image-shape .label,#chatgpt-mermaid-\_r_2dv\_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-\_r_2dv\_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-\_r_2dv\_ .rough-node .label,#chatgpt-mermaid-\_r_2dv\_ .node .label,#chatgpt-mermaid-\_r_2dv\_ .image-shape .label,#chatgpt-mermaid-\_r_2dv\_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-\_r_2dv\_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-\_r_2dv\_ .root .anchor path{fill:rgba(255, 255, 255, 0.4980392156862745)!important;stroke-width:0;stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2dv\_ .arrowheadPath{fill:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2dv\_ .edgePath .path{stroke:rgba(255, 255, 255, 0.4980392156862745);stroke-width:1px;}#chatgpt-mermaid-\_r_2dv\_ .flowchart-link{stroke:rgba(255, 255, 255, 0.4980392156862745);fill:none;}#chatgpt-mermaid-\_r_2dv\_ .edgeLabel{background-color:rgba(24, 24, 25, 1);text-align:center;}#chatgpt-mermaid-\_r_2dv\_ .edgeLabel p{background-color:rgba(24, 24, 25, 1);}#chatgpt-mermaid-\_r_2dv\_ .edgeLabel rect{opacity:0.5;background-color:rgba(24, 24, 25, 1);fill:rgba(24, 24, 25, 1);}#chatgpt-mermaid-\_r_2dv\_ .labelBkg{background-color:rgba(24, 24, 25, 0.5);}#chatgpt-mermaid-\_r_2dv\_ .cluster rect{fill:rgba(255, 255, 255, 0.03137254901960784);stroke:rgba(255, 255, 255, 0.082);stroke-width:1px;}#chatgpt-mermaid-\_r_2dv\_ .cluster text{fill:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2dv\_ .cluster span{color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2dv\_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:12px;background:rgba(255, 255, 255, 0.03137254901960784);border:1px solid rgba(255, 255, 255, 0.082);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-\_r_2dv\_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2dv\_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-\_r_2dv\_ .icon-shape,#chatgpt-mermaid-\_r_2dv\_ .image-shape{background-color:rgba(24, 24, 25, 1);text-align:center;}#chatgpt-mermaid-\_r_2dv\_ .icon-shape p,#chatgpt-mermaid-\_r_2dv\_ .image-shape p{background-color:rgba(24, 24, 25, 1);padding:2px;}#chatgpt-mermaid-\_r_2dv\_ .icon-shape .label rect,#chatgpt-mermaid-\_r_2dv\_ .image-shape .label rect{opacity:0.5;background-color:rgba(24, 24, 25, 1);fill:rgba(24, 24, 25, 1);}#chatgpt-mermaid-\_r_2dv\_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-\_r_2dv\_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-\_r_2dv\_ .node .neo-node{stroke:rgb(31, 78, 148);}#chatgpt-mermaid-\_r_2dv\_ [data-look="neo"].node rect,#chatgpt-mermaid-\_r_2dv\_ [data-look="neo"].cluster rect,#chatgpt-mermaid-\_r_2dv\_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-\_r_2dv\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2dv\_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\_r_2dv\_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-\_r_2dv\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\_r_2dv\_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2dv\_ [data-look="neo"].node .neo-line path{stroke:rgb(31, 78, 148);filter:none;}#chatgpt-mermaid-\_r_2dv\_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-\_r_2dv\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2dv\_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\_r_2dv\_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-\_r_2dv\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2dv\_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\_r_2dv\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2dv\_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(153, 206, 255);}#chatgpt-mermaid-\_r_2dv\_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(153, 206, 255);}#chatgpt-mermaid-\_r_2dv\_ .node tspan[font-weight="normal"],#chatgpt-mermaid-\_r_2dv\_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-\_r_2dv\_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(0, 14, 26);stroke:rgb(26, 62, 95);stroke-width:1px;}#chatgpt-mermaid-\_r_2dv\_ .node rect,#chatgpt-mermaid-\_r_2dv\_ .node circle,#chatgpt-mermaid-\_r_2dv\_ .node ellipse,#chatgpt-mermaid-\_r_2dv\_ .node polygon,#chatgpt-mermaid-\_r_2dv\_ .node path{fill:rgb(0, 40, 77);stroke:rgba(255, 255, 255, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_2dv\_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-\_r_2dv\_ .mermaid-decision .label-container{fill:rgb(0, 14, 26);stroke:rgb(26, 62, 95);stroke-dasharray:2,2;}#chatgpt-mermaid-\_r_2dv\_ .edgePaths .flowchart-link{stroke:rgba(255, 255, 255, 0.498);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-\_r_2dv\_ .marker{fill:rgba(255, 255, 255, 0.498);stroke:rgba(255, 255, 255, 0.498);}#chatgpt-mermaid-\_r_2dv\_ :root{--mermaid-font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;}User QueryVerify Selected SourcesRewrite Contextual QueryGenerate Query Embeddingpgvector Similarity SearchApply Access FiltersSelect Top 6 PassagesAssemble Grounded ContextGroq LLMAnswer with Citations

The retrieval service can rewrite short or pronoun-based follow-up questions using up to two previous user turns.

For example:

| User message            | Contextual retrieval query                                  |
| ----------------------- | ----------------------------------------------------------- |
| Explain Day 5           | Explain Day 5 activities from the roadmap                   |
| What should I complete? | Required tasks and completion criteria for Day 5            |
| Explain it further      | Expanded explanation of the previously discussed Day 5 task |

These are illustrative examples of contextual query rewriting.

### **5.2 Cosine similarity**

Ring measures semantic relevance using cosine similarity between the query embedding and stored document embeddings.

\\[ \text{Similarity}(A,B)= \frac{A\cdot B}{\\|A\\|\\|B\\|} \\]

The pgvector cosine distance operator is converted into a similarity score:

```
1 - (embedding <=> query_embedding)
```

Minimum similarity

# **0.50**

Default threshold

Top-K retrieval

# **6**

Maximum retrieved passages

Retrieval is restricted using `user_id`, `conversation_id`, `sources_enabled`, `connection_id`, selected `document_ids`, and document readiness status.

### **5.3 Whole-document retrieval**

Standard semantic retrieval is insufficient when the user requests a complete summary, comprehensive explanation, or comparison across documents.

Ring detects these intents using the `WHOLE` expression and switches to whole-document retrieval.

\#chatgpt-mermaid-\_r_2ef\_{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;fill:rgb(255, 255, 255);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\_r_2ef\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2ef\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2ef\_ .error-icon{fill:rgba(255, 255, 255, 0.03137254901960784);}#chatgpt-mermaid-\_r_2ef\_ .error-text{fill:rgb(255, 255, 255);stroke:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2ef\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\_r_2ef\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\_r_2ef\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\_r_2ef\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\_r_2ef\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\_r_2ef\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\_r_2ef\_ .marker{fill:rgba(255, 255, 255, 0.4980392156862745);stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2ef\_ .marker.cross{stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2ef\_ svg{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;}#chatgpt-mermaid-\_r_2ef\_ p{margin:0;}#chatgpt-mermaid-\_r_2ef\_ .label{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2ef\_ .cluster-label text{fill:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2ef\_ .cluster-label span{color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2ef\_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-\_r_2ef\_ .label text,#chatgpt-mermaid-\_r_2ef\_ span{fill:rgb(255, 255, 255);color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2ef\_ .node rect,#chatgpt-mermaid-\_r_2ef\_ .node circle,#chatgpt-mermaid-\_r_2ef\_ .node ellipse,#chatgpt-mermaid-\_r_2ef\_ .node polygon,#chatgpt-mermaid-\_r_2ef\_ .node path{fill:rgb(26, 40, 62);stroke:rgb(31, 78, 148);stroke-width:1px;}#chatgpt-mermaid-\_r_2ef\_ .rough-node .label text,#chatgpt-mermaid-\_r_2ef\_ .node .label text,#chatgpt-mermaid-\_r_2ef\_ .image-shape .label,#chatgpt-mermaid-\_r_2ef\_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-\_r_2ef\_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-\_r_2ef\_ .rough-node .label,#chatgpt-mermaid-\_r_2ef\_ .node .label,#chatgpt-mermaid-\_r_2ef\_ .image-shape .label,#chatgpt-mermaid-\_r_2ef\_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-\_r_2ef\_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-\_r_2ef\_ .root .anchor path{fill:rgba(255, 255, 255, 0.4980392156862745)!important;stroke-width:0;stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2ef\_ .arrowheadPath{fill:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2ef\_ .edgePath .path{stroke:rgba(255, 255, 255, 0.4980392156862745);stroke-width:1px;}#chatgpt-mermaid-\_r_2ef\_ .flowchart-link{stroke:rgba(255, 255, 255, 0.4980392156862745);fill:none;}#chatgpt-mermaid-\_r_2ef\_ .edgeLabel{background-color:rgba(24, 24, 25, 1);text-align:center;}#chatgpt-mermaid-\_r_2ef\_ .edgeLabel p{background-color:rgba(24, 24, 25, 1);}#chatgpt-mermaid-\_r_2ef\_ .edgeLabel rect{opacity:0.5;background-color:rgba(24, 24, 25, 1);fill:rgba(24, 24, 25, 1);}#chatgpt-mermaid-\_r_2ef\_ .labelBkg{background-color:rgba(24, 24, 25, 0.5);}#chatgpt-mermaid-\_r_2ef\_ .cluster rect{fill:rgba(255, 255, 255, 0.03137254901960784);stroke:rgba(255, 255, 255, 0.082);stroke-width:1px;}#chatgpt-mermaid-\_r_2ef\_ .cluster text{fill:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2ef\_ .cluster span{color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2ef\_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:12px;background:rgba(255, 255, 255, 0.03137254901960784);border:1px solid rgba(255, 255, 255, 0.082);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-\_r_2ef\_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2ef\_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-\_r_2ef\_ .icon-shape,#chatgpt-mermaid-\_r_2ef\_ .image-shape{background-color:rgba(24, 24, 25, 1);text-align:center;}#chatgpt-mermaid-\_r_2ef\_ .icon-shape p,#chatgpt-mermaid-\_r_2ef\_ .image-shape p{background-color:rgba(24, 24, 25, 1);padding:2px;}#chatgpt-mermaid-\_r_2ef\_ .icon-shape .label rect,#chatgpt-mermaid-\_r_2ef\_ .image-shape .label rect{opacity:0.5;background-color:rgba(24, 24, 25, 1);fill:rgba(24, 24, 25, 1);}#chatgpt-mermaid-\_r_2ef\_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-\_r_2ef\_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-\_r_2ef\_ .node .neo-node{stroke:rgb(31, 78, 148);}#chatgpt-mermaid-\_r_2ef\_ [data-look="neo"].node rect,#chatgpt-mermaid-\_r_2ef\_ [data-look="neo"].cluster rect,#chatgpt-mermaid-\_r_2ef\_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-\_r_2ef\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2ef\_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\_r_2ef\_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-\_r_2ef\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\_r_2ef\_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2ef\_ [data-look="neo"].node .neo-line path{stroke:rgb(31, 78, 148);filter:none;}#chatgpt-mermaid-\_r_2ef\_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-\_r_2ef\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2ef\_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\_r_2ef\_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-\_r_2ef\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2ef\_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\_r_2ef\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2ef\_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(153, 206, 255);}#chatgpt-mermaid-\_r_2ef\_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(153, 206, 255);}#chatgpt-mermaid-\_r_2ef\_ .node tspan[font-weight="normal"],#chatgpt-mermaid-\_r_2ef\_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-\_r_2ef\_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(0, 14, 26);stroke:rgb(26, 62, 95);stroke-width:1px;}#chatgpt-mermaid-\_r_2ef\_ .node rect,#chatgpt-mermaid-\_r_2ef\_ .node circle,#chatgpt-mermaid-\_r_2ef\_ .node ellipse,#chatgpt-mermaid-\_r_2ef\_ .node polygon,#chatgpt-mermaid-\_r_2ef\_ .node path{fill:rgb(0, 40, 77);stroke:rgba(255, 255, 255, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_2ef\_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-\_r_2ef\_ .mermaid-decision .label-container{fill:rgb(0, 14, 26);stroke:rgb(26, 62, 95);stroke-dasharray:2,2;}#chatgpt-mermaid-\_r_2ef\_ .edgePaths .flowchart-link{stroke:rgba(255, 255, 255, 0.498);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-\_r_2ef\_ .marker{fill:rgba(255, 255, 255, 0.498);stroke:rgba(255, 255, 255, 0.498);}#chatgpt-mermaid-\_r_2ef\_ :root{--mermaid-font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;}Summary or ComparisonRequestRetrieve All Selected ChunksContext Exceeds 16K Tokens?Assemble Full ContextSplit into 12K Token BatchesSummarize Individual SectionsCombine Section SummariesGenerate Final AnswerVerify Document CoverageReturn Cited ResponseNoYes

| Configuration                | Value                         |
| ---------------------------- | ----------------------------- |
| Maximum assembled context    | 16,000 tokens                 |
| Section reduction batch size | 12,000 tokens                 |
| Retrieval scope              | All selected ready chunks     |
| Reduction strategy           | Map-reduce                    |
| Citation preservation        | Original citation identifiers |

### **5.4 Retrieval strategy selection**

| User intent                 | Retrieval strategy          |
| --------------------------- | --------------------------- |
| Explain a specific topic    | Targeted semantic retrieval |
| Answer a factual question   | Targeted semantic retrieval |
| Explain a previous answer   | Contextual query rewriting  |
| Summarize a document        | Whole-document retrieval    |
| Compare selected documents  | Whole-document retrieval    |
| Provide a complete overview | Whole-document retrieval    |

## **6. Document Freshness and Permission Verification**

Unlike static RAG implementations, Ring verifies document accessibility and freshness before every source-grounded turn.

\#chatgpt-mermaid-\_r_2em\_{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;fill:rgb(255, 255, 255);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\_r_2em\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2em\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2em\_ .error-icon{fill:rgba(255, 255, 255, 0.03137254901960784);}#chatgpt-mermaid-\_r_2em\_ .error-text{fill:rgb(255, 255, 255);stroke:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2em\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\_r_2em\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\_r_2em\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\_r_2em\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\_r_2em\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\_r_2em\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\_r_2em\_ .marker{fill:rgba(255, 255, 255, 0.4980392156862745);stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2em\_ .marker.cross{stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2em\_ svg{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;}#chatgpt-mermaid-\_r_2em\_ p{margin:0;}#chatgpt-mermaid-\_r_2em\_ .label{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2em\_ .cluster-label text{fill:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2em\_ .cluster-label span{color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2em\_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-\_r_2em\_ .label text,#chatgpt-mermaid-\_r_2em\_ span{fill:rgb(255, 255, 255);color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2em\_ .node rect,#chatgpt-mermaid-\_r_2em\_ .node circle,#chatgpt-mermaid-\_r_2em\_ .node ellipse,#chatgpt-mermaid-\_r_2em\_ .node polygon,#chatgpt-mermaid-\_r_2em\_ .node path{fill:rgb(26, 40, 62);stroke:rgb(31, 78, 148);stroke-width:1px;}#chatgpt-mermaid-\_r_2em\_ .rough-node .label text,#chatgpt-mermaid-\_r_2em\_ .node .label text,#chatgpt-mermaid-\_r_2em\_ .image-shape .label,#chatgpt-mermaid-\_r_2em\_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-\_r_2em\_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-\_r_2em\_ .rough-node .label,#chatgpt-mermaid-\_r_2em\_ .node .label,#chatgpt-mermaid-\_r_2em\_ .image-shape .label,#chatgpt-mermaid-\_r_2em\_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-\_r_2em\_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-\_r_2em\_ .root .anchor path{fill:rgba(255, 255, 255, 0.4980392156862745)!important;stroke-width:0;stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2em\_ .arrowheadPath{fill:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2em\_ .edgePath .path{stroke:rgba(255, 255, 255, 0.4980392156862745);stroke-width:1px;}#chatgpt-mermaid-\_r_2em\_ .flowchart-link{stroke:rgba(255, 255, 255, 0.4980392156862745);fill:none;}#chatgpt-mermaid-\_r_2em\_ .edgeLabel{background-color:rgba(24, 24, 25, 1);text-align:center;}#chatgpt-mermaid-\_r_2em\_ .edgeLabel p{background-color:rgba(24, 24, 25, 1);}#chatgpt-mermaid-\_r_2em\_ .edgeLabel rect{opacity:0.5;background-color:rgba(24, 24, 25, 1);fill:rgba(24, 24, 25, 1);}#chatgpt-mermaid-\_r_2em\_ .labelBkg{background-color:rgba(24, 24, 25, 0.5);}#chatgpt-mermaid-\_r_2em\_ .cluster rect{fill:rgba(255, 255, 255, 0.03137254901960784);stroke:rgba(255, 255, 255, 0.082);stroke-width:1px;}#chatgpt-mermaid-\_r_2em\_ .cluster text{fill:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2em\_ .cluster span{color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2em\_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:12px;background:rgba(255, 255, 255, 0.03137254901960784);border:1px solid rgba(255, 255, 255, 0.082);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-\_r_2em\_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2em\_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-\_r_2em\_ .icon-shape,#chatgpt-mermaid-\_r_2em\_ .image-shape{background-color:rgba(24, 24, 25, 1);text-align:center;}#chatgpt-mermaid-\_r_2em\_ .icon-shape p,#chatgpt-mermaid-\_r_2em\_ .image-shape p{background-color:rgba(24, 24, 25, 1);padding:2px;}#chatgpt-mermaid-\_r_2em\_ .icon-shape .label rect,#chatgpt-mermaid-\_r_2em\_ .image-shape .label rect{opacity:0.5;background-color:rgba(24, 24, 25, 1);fill:rgba(24, 24, 25, 1);}#chatgpt-mermaid-\_r_2em\_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-\_r_2em\_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-\_r_2em\_ .node .neo-node{stroke:rgb(31, 78, 148);}#chatgpt-mermaid-\_r_2em\_ [data-look="neo"].node rect,#chatgpt-mermaid-\_r_2em\_ [data-look="neo"].cluster rect,#chatgpt-mermaid-\_r_2em\_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-\_r_2em\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2em\_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\_r_2em\_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-\_r_2em\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\_r_2em\_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2em\_ [data-look="neo"].node .neo-line path{stroke:rgb(31, 78, 148);filter:none;}#chatgpt-mermaid-\_r_2em\_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-\_r_2em\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2em\_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\_r_2em\_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-\_r_2em\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2em\_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\_r_2em\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2em\_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(153, 206, 255);}#chatgpt-mermaid-\_r_2em\_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(153, 206, 255);}#chatgpt-mermaid-\_r_2em\_ .node tspan[font-weight="normal"],#chatgpt-mermaid-\_r_2em\_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-\_r_2em\_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(0, 14, 26);stroke:rgb(26, 62, 95);stroke-width:1px;}#chatgpt-mermaid-\_r_2em\_ .node rect,#chatgpt-mermaid-\_r_2em\_ .node circle,#chatgpt-mermaid-\_r_2em\_ .node ellipse,#chatgpt-mermaid-\_r_2em\_ .node polygon,#chatgpt-mermaid-\_r_2em\_ .node path{fill:rgb(0, 40, 77);stroke:rgba(255, 255, 255, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_2em\_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-\_r_2em\_ .mermaid-decision .label-container{fill:rgb(0, 14, 26);stroke:rgb(26, 62, 95);stroke-dasharray:2,2;}#chatgpt-mermaid-\_r_2em\_ .edgePaths .flowchart-link{stroke:rgba(255, 255, 255, 0.498);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-\_r_2em\_ .marker{fill:rgba(255, 255, 255, 0.498);stroke:rgba(255, 255, 255, 0.498);}#chatgpt-mermaid-\_r_2em\_ :root{--mermaid-font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;}Grounded Chat RequestVerify Drive ConnectionCheck Document PermissionsCompare Modified TimeDocument StateContinue RetrievalHTTP 409HTTP 404Refresh or Remove SourceRetry RequestUnchangedModifiedUnavailable

If a selected document has changed or become inaccessible, grounded generation stops until the document is refreshed, removed, or source retrieval is disabled.

This ensures that responses are not silently generated using outdated or unauthorized document content.

## **7. Grounded Generation and Citation System**

Ring maintains a distinction between retrieved document content and trusted application instructions.

Retrieved passages are wrapped in an `untrusted_drive_passages` JSON structure before being supplied to the language model.

LangSmith tracing is disabled for this document-grounding process.

### **7.1 Citation generation lifecycle**

\#chatgpt-mermaid-\_r_2et\_{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;fill:rgb(255, 255, 255);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\_r_2et\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2et\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2et\_ .error-icon{fill:rgba(255, 255, 255, 0.03137254901960784);}#chatgpt-mermaid-\_r_2et\_ .error-text{fill:rgb(255, 255, 255);stroke:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2et\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\_r_2et\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\_r_2et\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\_r_2et\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\_r_2et\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\_r_2et\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\_r_2et\_ .marker{fill:rgba(255, 255, 255, 0.4980392156862745);stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2et\_ .marker.cross{stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2et\_ svg{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;}#chatgpt-mermaid-\_r_2et\_ p{margin:0;}#chatgpt-mermaid-\_r_2et\_ .label{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2et\_ .cluster-label text{fill:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2et\_ .cluster-label span{color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2et\_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-\_r_2et\_ .label text,#chatgpt-mermaid-\_r_2et\_ span{fill:rgb(255, 255, 255);color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2et\_ .node rect,#chatgpt-mermaid-\_r_2et\_ .node circle,#chatgpt-mermaid-\_r_2et\_ .node ellipse,#chatgpt-mermaid-\_r_2et\_ .node polygon,#chatgpt-mermaid-\_r_2et\_ .node path{fill:rgb(26, 40, 62);stroke:rgb(31, 78, 148);stroke-width:1px;}#chatgpt-mermaid-\_r_2et\_ .rough-node .label text,#chatgpt-mermaid-\_r_2et\_ .node .label text,#chatgpt-mermaid-\_r_2et\_ .image-shape .label,#chatgpt-mermaid-\_r_2et\_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-\_r_2et\_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-\_r_2et\_ .rough-node .label,#chatgpt-mermaid-\_r_2et\_ .node .label,#chatgpt-mermaid-\_r_2et\_ .image-shape .label,#chatgpt-mermaid-\_r_2et\_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-\_r_2et\_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-\_r_2et\_ .root .anchor path{fill:rgba(255, 255, 255, 0.4980392156862745)!important;stroke-width:0;stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2et\_ .arrowheadPath{fill:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2et\_ .edgePath .path{stroke:rgba(255, 255, 255, 0.4980392156862745);stroke-width:1px;}#chatgpt-mermaid-\_r_2et\_ .flowchart-link{stroke:rgba(255, 255, 255, 0.4980392156862745);fill:none;}#chatgpt-mermaid-\_r_2et\_ .edgeLabel{background-color:rgba(24, 24, 25, 1);text-align:center;}#chatgpt-mermaid-\_r_2et\_ .edgeLabel p{background-color:rgba(24, 24, 25, 1);}#chatgpt-mermaid-\_r_2et\_ .edgeLabel rect{opacity:0.5;background-color:rgba(24, 24, 25, 1);fill:rgba(24, 24, 25, 1);}#chatgpt-mermaid-\_r_2et\_ .labelBkg{background-color:rgba(24, 24, 25, 0.5);}#chatgpt-mermaid-\_r_2et\_ .cluster rect{fill:rgba(255, 255, 255, 0.03137254901960784);stroke:rgba(255, 255, 255, 0.082);stroke-width:1px;}#chatgpt-mermaid-\_r_2et\_ .cluster text{fill:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2et\_ .cluster span{color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2et\_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:12px;background:rgba(255, 255, 255, 0.03137254901960784);border:1px solid rgba(255, 255, 255, 0.082);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-\_r_2et\_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2et\_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-\_r_2et\_ .icon-shape,#chatgpt-mermaid-\_r_2et\_ .image-shape{background-color:rgba(24, 24, 25, 1);text-align:center;}#chatgpt-mermaid-\_r_2et\_ .icon-shape p,#chatgpt-mermaid-\_r_2et\_ .image-shape p{background-color:rgba(24, 24, 25, 1);padding:2px;}#chatgpt-mermaid-\_r_2et\_ .icon-shape .label rect,#chatgpt-mermaid-\_r_2et\_ .image-shape .label rect{opacity:0.5;background-color:rgba(24, 24, 25, 1);fill:rgba(24, 24, 25, 1);}#chatgpt-mermaid-\_r_2et\_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-\_r_2et\_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-\_r_2et\_ .node .neo-node{stroke:rgb(31, 78, 148);}#chatgpt-mermaid-\_r_2et\_ [data-look="neo"].node rect,#chatgpt-mermaid-\_r_2et\_ [data-look="neo"].cluster rect,#chatgpt-mermaid-\_r_2et\_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-\_r_2et\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2et\_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\_r_2et\_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-\_r_2et\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\_r_2et\_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2et\_ [data-look="neo"].node .neo-line path{stroke:rgb(31, 78, 148);filter:none;}#chatgpt-mermaid-\_r_2et\_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-\_r_2et\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2et\_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\_r_2et\_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-\_r_2et\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2et\_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\_r_2et\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2et\_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(153, 206, 255);}#chatgpt-mermaid-\_r_2et\_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(153, 206, 255);}#chatgpt-mermaid-\_r_2et\_ .node tspan[font-weight="normal"],#chatgpt-mermaid-\_r_2et\_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-\_r_2et\_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(0, 14, 26);stroke:rgb(26, 62, 95);stroke-width:1px;}#chatgpt-mermaid-\_r_2et\_ .node rect,#chatgpt-mermaid-\_r_2et\_ .node circle,#chatgpt-mermaid-\_r_2et\_ .node ellipse,#chatgpt-mermaid-\_r_2et\_ .node polygon,#chatgpt-mermaid-\_r_2et\_ .node path{fill:rgb(0, 40, 77);stroke:rgba(255, 255, 255, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_2et\_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-\_r_2et\_ .mermaid-decision .label-container{fill:rgb(0, 14, 26);stroke:rgb(26, 62, 95);stroke-dasharray:2,2;}#chatgpt-mermaid-\_r_2et\_ .edgePaths .flowchart-link{stroke:rgba(255, 255, 255, 0.498);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-\_r_2et\_ .marker{fill:rgba(255, 255, 255, 0.498);stroke:rgba(255, 255, 255, 0.498);}#chatgpt-mermaid-\_r_2et\_ :root{--mermaid-font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;}Retrieved PassagesAssign Citation IDsLLM GenerationValidate MarkersBuild Citation MetadataStream ResponsePersist Message

The model generates responses using turn-local numeric citation markers, such as `[1]` and `[2]`.

The server validates these markers against the retrieved passage map and removes unsupported citation markers, associated invalid lines, and model-invented URLs.

For whole-document summaries, the system additionally verifies that every selected document is represented in the citations.

### **7.2 Citation metadata**

Each validated citation contains information similar to the following:

```
{
  "document_id": "document_identifier",
  "chunk_number": 12,
  "name": "30 Days AI Agent Roadmap.pdf",
  "page": 2,
  "heading": "Day 5",
  "url": "https://drive.google.com/open?id=FILE_ID"
}
```

Citation metadata is returned through the response or SSE `done` event and persisted alongside the assistant message.

The identifiers above are illustrative placeholders, not actual database records.

## **8. Conversation Memory RAG**

Ring's second retrieval pipeline provides long-term personalization by retrieving relevant information from previous conversations.

Unlike Document RAG, Memory RAG operates on conversation history, explicitly stored memory nodes, and structured user profiles.

### **8.1 Memory architecture**

\#chatgpt-mermaid-\_r_2f9\_{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;fill:rgb(255, 255, 255);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\_r_2f9\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2f9\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2f9\_ .error-icon{fill:rgba(255, 255, 255, 0.03137254901960784);}#chatgpt-mermaid-\_r_2f9\_ .error-text{fill:rgb(255, 255, 255);stroke:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2f9\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\_r_2f9\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\_r_2f9\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\_r_2f9\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\_r_2f9\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\_r_2f9\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\_r_2f9\_ .marker{fill:rgba(255, 255, 255, 0.4980392156862745);stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2f9\_ .marker.cross{stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2f9\_ svg{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;}#chatgpt-mermaid-\_r_2f9\_ p{margin:0;}#chatgpt-mermaid-\_r_2f9\_ .label{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2f9\_ .cluster-label text{fill:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2f9\_ .cluster-label span{color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2f9\_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-\_r_2f9\_ .label text,#chatgpt-mermaid-\_r_2f9\_ span{fill:rgb(255, 255, 255);color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2f9\_ .node rect,#chatgpt-mermaid-\_r_2f9\_ .node circle,#chatgpt-mermaid-\_r_2f9\_ .node ellipse,#chatgpt-mermaid-\_r_2f9\_ .node polygon,#chatgpt-mermaid-\_r_2f9\_ .node path{fill:rgb(26, 40, 62);stroke:rgb(31, 78, 148);stroke-width:1px;}#chatgpt-mermaid-\_r_2f9\_ .rough-node .label text,#chatgpt-mermaid-\_r_2f9\_ .node .label text,#chatgpt-mermaid-\_r_2f9\_ .image-shape .label,#chatgpt-mermaid-\_r_2f9\_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-\_r_2f9\_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-\_r_2f9\_ .rough-node .label,#chatgpt-mermaid-\_r_2f9\_ .node .label,#chatgpt-mermaid-\_r_2f9\_ .image-shape .label,#chatgpt-mermaid-\_r_2f9\_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-\_r_2f9\_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-\_r_2f9\_ .root .anchor path{fill:rgba(255, 255, 255, 0.4980392156862745)!important;stroke-width:0;stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2f9\_ .arrowheadPath{fill:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2f9\_ .edgePath .path{stroke:rgba(255, 255, 255, 0.4980392156862745);stroke-width:1px;}#chatgpt-mermaid-\_r_2f9\_ .flowchart-link{stroke:rgba(255, 255, 255, 0.4980392156862745);fill:none;}#chatgpt-mermaid-\_r_2f9\_ .edgeLabel{background-color:rgba(24, 24, 25, 1);text-align:center;}#chatgpt-mermaid-\_r_2f9\_ .edgeLabel p{background-color:rgba(24, 24, 25, 1);}#chatgpt-mermaid-\_r_2f9\_ .edgeLabel rect{opacity:0.5;background-color:rgba(24, 24, 25, 1);fill:rgba(24, 24, 25, 1);}#chatgpt-mermaid-\_r_2f9\_ .labelBkg{background-color:rgba(24, 24, 25, 0.5);}#chatgpt-mermaid-\_r_2f9\_ .cluster rect{fill:rgba(255, 255, 255, 0.03137254901960784);stroke:rgba(255, 255, 255, 0.082);stroke-width:1px;}#chatgpt-mermaid-\_r_2f9\_ .cluster text{fill:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2f9\_ .cluster span{color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2f9\_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:12px;background:rgba(255, 255, 255, 0.03137254901960784);border:1px solid rgba(255, 255, 255, 0.082);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-\_r_2f9\_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2f9\_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-\_r_2f9\_ .icon-shape,#chatgpt-mermaid-\_r_2f9\_ .image-shape{background-color:rgba(24, 24, 25, 1);text-align:center;}#chatgpt-mermaid-\_r_2f9\_ .icon-shape p,#chatgpt-mermaid-\_r_2f9\_ .image-shape p{background-color:rgba(24, 24, 25, 1);padding:2px;}#chatgpt-mermaid-\_r_2f9\_ .icon-shape .label rect,#chatgpt-mermaid-\_r_2f9\_ .image-shape .label rect{opacity:0.5;background-color:rgba(24, 24, 25, 1);fill:rgba(24, 24, 25, 1);}#chatgpt-mermaid-\_r_2f9\_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-\_r_2f9\_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-\_r_2f9\_ .node .neo-node{stroke:rgb(31, 78, 148);}#chatgpt-mermaid-\_r_2f9\_ [data-look="neo"].node rect,#chatgpt-mermaid-\_r_2f9\_ [data-look="neo"].cluster rect,#chatgpt-mermaid-\_r_2f9\_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-\_r_2f9\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2f9\_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\_r_2f9\_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-\_r_2f9\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\_r_2f9\_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2f9\_ [data-look="neo"].node .neo-line path{stroke:rgb(31, 78, 148);filter:none;}#chatgpt-mermaid-\_r_2f9\_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-\_r_2f9\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2f9\_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\_r_2f9\_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-\_r_2f9\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2f9\_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\_r_2f9\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2f9\_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(153, 206, 255);}#chatgpt-mermaid-\_r_2f9\_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(153, 206, 255);}#chatgpt-mermaid-\_r_2f9\_ .node tspan[font-weight="normal"],#chatgpt-mermaid-\_r_2f9\_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-\_r_2f9\_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(0, 14, 26);stroke:rgb(26, 62, 95);stroke-width:1px;}#chatgpt-mermaid-\_r_2f9\_ .node rect,#chatgpt-mermaid-\_r_2f9\_ .node circle,#chatgpt-mermaid-\_r_2f9\_ .node ellipse,#chatgpt-mermaid-\_r_2f9\_ .node polygon,#chatgpt-mermaid-\_r_2f9\_ .node path{fill:rgb(0, 40, 77);stroke:rgba(255, 255, 255, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_2f9\_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-\_r_2f9\_ .mermaid-decision .label-container{fill:rgb(0, 14, 26);stroke:rgb(26, 62, 95);stroke-dasharray:2,2;}#chatgpt-mermaid-\_r_2f9\_ .edgePaths .flowchart-link{stroke:rgba(255, 255, 255, 0.498);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-\_r_2f9\_ .marker{fill:rgba(255, 255, 255, 0.498);stroke:rgba(255, 255, 255, 0.498);}#chatgpt-mermaid-\_r_2f9\_ :root{--mermaid-font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;}User ConversationConversation TranscriptConversation ChunksExplicit Memory NodesGemini Embeddingsmemory_vectorsmemory_profilesNew User QueryMemory RetrievalFilter Suppressed MemoriesRelevant Personal ContextGroq LLMPersonalized Response

### **8.2 Memory storage model**

| Storage                    | Purpose                                       |
| -------------------------- | --------------------------------------------- |
| `conversations.transcript` | Raw user conversation history                 |
| `memory_vectors`           | Embedded conversation chunks and memory nodes |
| `memory_profiles`          | Structured personal memory                    |
| `_suppressed`              | Tracking forgotten or deleted facts           |

The `memory_vectors` table distinguishes between two memory types:

| Kind    | Description                                   |
| ------- | --------------------------------------------- |
| `chunk` | Embedded historical conversation content      |
| `node`  | Explicit or user-corrected memory information |

### **8.3 Memory retrieval strategy**

The `search_user_context()` function retrieves relevant personal information by combining semantic vector retrieval with keyword-based fallback.

The retrieval process:

1. Receives the current user query.
2. Uses embedding-based cosine similarity when embeddings are available.
3. Restricts retrieval to conversations owned by the authenticated user.
4. Filters suppressed memory information.
5. Falls back to keyword retrieval when embeddings are unavailable.
6. Supplies relevant personal context to the language model.

### **8.4 Memory and document isolation**

Ring deliberately prevents automatic personal memory injection during document-grounded turns.

**Document RAG**

Selected documents

Document vectors

Source citations

Drive permissions

**Memory RAG**

Personal history

Memory vectors

User profiles

Suppression filters

**Isolated contextual boundaries**

Shared embedding infrastructure, independent retrieval contexts.

This architectural boundary prevents personal memory from overriding document-grounded information or being automatically introduced into source-specific responses.

## **9. External Actions and Multi-Turn State**

Ring supports active multi-turn action workflows through the `conversation_actions` mechanism.

Pending actions are checked before document retrieval, allowing follow-up messages to continue an existing workflow instead of being interpreted as new semantic search queries.

Groq LLMDocument RAGAction StateAssistant APIUserGroq LLMDocument RAGAction StateAssistant APIUser#chatgpt-mermaid-\_r_2fm\_{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;fill:rgb(255, 255, 255);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\_r_2fm\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2fm\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2fm\_ .error-icon{fill:rgba(255, 255, 255, 0.03137254901960784);}#chatgpt-mermaid-\_r_2fm\_ .error-text{fill:rgb(255, 255, 255);stroke:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2fm\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\_r_2fm\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\_r_2fm\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\_r_2fm\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\_r_2fm\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\_r_2fm\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\_r_2fm\_ .marker{fill:rgba(255, 255, 255, 0.4980392156862745);stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2fm\_ .marker.cross{stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2fm\_ svg{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;}#chatgpt-mermaid-\_r_2fm\_ p{margin:0;}#chatgpt-mermaid-\_r_2fm\_ .actor{stroke:rgb(31, 78, 148);fill:rgb(26, 40, 62);stroke-width:1;}#chatgpt-mermaid-\_r_2fm\_ rect.actor.outer-path[data-look="neo"]{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2fm\_ rect.note[data-look="neo"]{stroke:rgb(58, 132, 63);fill:rgba(255, 255, 255, 0.03137254901960784);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2fm\_ text.actor>tspan{fill:rgb(255, 255, 255);stroke:none;}#chatgpt-mermaid-\_r_2fm\_ .actor-line{stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2fm\_ .innerArc{stroke-width:1.5;stroke-dasharray:none;}#chatgpt-mermaid-\_r_2fm\_ .messageLine0{stroke-width:1.5;stroke-dasharray:none;stroke:rgb(174, 174, 175);}#chatgpt-mermaid-\_r_2fm\_ .messageLine1{stroke-width:1.5;stroke-dasharray:2,2;stroke:rgb(174, 174, 175);}#chatgpt-mermaid-\_r_2fm\_ [id$="-arrowhead"] path{fill:rgb(174, 174, 175);stroke:rgb(174, 174, 175);}#chatgpt-mermaid-\_r_2fm\_ .sequenceNumber{fill:rgba(24, 24, 25, 1);}#chatgpt-mermaid-\_r_2fm\_ [id$="-sequencenumber"]{fill:rgb(174, 174, 175);}#chatgpt-mermaid-\_r_2fm\_ [id$="-crosshead"] path{fill:rgb(174, 174, 175);stroke:rgb(174, 174, 175);}#chatgpt-mermaid-\_r_2fm\_ .messageText{fill:rgb(255, 255, 255);stroke:none;}#chatgpt-mermaid-\_r_2fm\_ .labelBox{stroke:rgba(255, 255, 255, 0.082);fill:rgba(24, 24, 25, 1);filter:none;}#chatgpt-mermaid-\_r_2fm\_ .labelText,#chatgpt-mermaid-\_r_2fm\_ .labelText>tspan{fill:rgb(255, 255, 255);stroke:none;}#chatgpt-mermaid-\_r_2fm\_ .loopText,#chatgpt-mermaid-\_r_2fm\_ .loopText>tspan{fill:rgb(255, 255, 255);stroke:none;}#chatgpt-mermaid-\_r_2fm\_ .sectionTitle,#chatgpt-mermaid-\_r_2fm\_ .sectionTitle>tspan{fill:rgb(255, 255, 255);stroke:none;}#chatgpt-mermaid-\_r_2fm\_ .loopLine{stroke-width:2px;stroke-dasharray:2,2;stroke:rgba(255, 255, 255, 0.082);fill:rgba(255, 255, 255, 0.082);}#chatgpt-mermaid-\_r_2fm\_ .note{stroke:rgb(58, 132, 63);fill:rgba(255, 255, 255, 0.03137254901960784);}#chatgpt-mermaid-\_r_2fm\_ .noteText,#chatgpt-mermaid-\_r_2fm\_ .noteText>tspan{fill:rgb(255, 255, 255);stroke:none;font-weight:normal;}#chatgpt-mermaid-\_r_2fm\_ .activation0{fill:rgba(255, 255, 255, 0.03137254901960784);stroke:hsla(0, 0%, 90%, 0.03137254901960784);}#chatgpt-mermaid-\_r_2fm\_ .activation1{fill:rgba(255, 255, 255, 0.03137254901960784);stroke:hsla(0, 0%, 90%, 0.03137254901960784);}#chatgpt-mermaid-\_r_2fm\_ .activation2{fill:rgba(255, 255, 255, 0.03137254901960784);stroke:hsla(0, 0%, 90%, 0.03137254901960784);}#chatgpt-mermaid-\_r_2fm\_ .actorPopupMenu{position:absolute;}#chatgpt-mermaid-\_r_2fm\_ .actorPopupMenuPanel{position:absolute;fill:rgb(26, 40, 62);box-shadow:0px 8px 16px 0px rgba(0,0,0,0.2);filter:drop-shadow(3px 5px 2px rgb(0 0 0 / 0.4));}#chatgpt-mermaid-\_r_2fm\_ .actor-man circle,#chatgpt-mermaid-\_r_2fm\_ line{fill:rgb(26, 40, 62);stroke-width:2px;}#chatgpt-mermaid-\_r_2fm\_ g rect.rect{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));stroke:rgb(31, 78, 148);}#chatgpt-mermaid-\_r_2fm\_ .node .neo-node{stroke:rgb(31, 78, 148);}#chatgpt-mermaid-\_r_2fm\_ [data-look="neo"].node rect,#chatgpt-mermaid-\_r_2fm\_ [data-look="neo"].cluster rect,#chatgpt-mermaid-\_r_2fm\_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-\_r_2fm\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2fm\_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\_r_2fm\_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-\_r_2fm\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\_r_2fm\_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2fm\_ [data-look="neo"].node .neo-line path{stroke:rgb(31, 78, 148);filter:none;}#chatgpt-mermaid-\_r_2fm\_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-\_r_2fm\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2fm\_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\_r_2fm\_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-\_r_2fm\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2fm\_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\_r_2fm\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2fm\_ :root{--mermaid-font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;}Draft an email about Day 5Check active actionNo active actionRetrieve relevant document contextPassages and citationsGenerate grounded draftEmail draftSend itResolve pending actionExisting action contextContinue action workflow

The sequence illustrates the intended interaction between grounded generation and action-state handling. Successful external execution and confirmation behavior require separate verification against the implementation.

### **9.1 Action continuity**

The action-state mechanism is designed to support natural follow-ups such as providing a missing recipient, refining an existing draft, or continuing an active external action.

This reduces unnecessary document retrieval and preserves conversational continuity.

## **10. Security and Privacy Architecture**

| Security mechanism              | Purpose                                                 |
| ------------------------------- | ------------------------------------------------------- |
| OAuth grant validation          | Verify authorized Google Drive access                   |
| User-level retrieval filtering  | Prevent cross-user document retrieval                   |
| Conversation-level filtering    | Restrict retrieval to selected chat sources             |
| Connection-level filtering      | Prevent retrieval from unrelated Drive connections      |
| Document freshness verification | Prevent stale document grounding                        |
| Atomic index publication        | Prevent revoked grants from publishing stale chunks     |
| Untrusted passage isolation     | Separate document content from application instructions |
| Citation validation             | Reject unsupported citation references                  |
| Memory suppression              | Exclude forgotten personal information                  |
| Disabled document tracing       | Limit document content exposure through tracing         |
| Cascade deletion                | Remove indexed documents after Drive disconnection      |

## **11. Data Lifecycle Management**

\#chatgpt-mermaid-\_r_2ft\_{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;fill:rgb(255, 255, 255);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\_r_2ft\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2ft\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2ft\_ .error-icon{fill:rgba(255, 255, 255, 0.03137254901960784);}#chatgpt-mermaid-\_r_2ft\_ .error-text{fill:rgb(255, 255, 255);stroke:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2ft\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\_r_2ft\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\_r_2ft\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\_r_2ft\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\_r_2ft\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\_r_2ft\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\_r_2ft\_ .marker{fill:rgba(255, 255, 255, 0.4980392156862745);stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2ft\_ .marker.cross{stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2ft\_ svg{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px;}#chatgpt-mermaid-\_r_2ft\_ p{margin:0;}#chatgpt-mermaid-\_r_2ft\_ defs [id$="-barbEnd"]{fill:rgba(255, 255, 255, 0.4980392156862745);stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2ft\_ g.stateGroup text{fill:rgb(31, 78, 148);stroke:none;font-size:10px;}#chatgpt-mermaid-\_r_2ft\_ g.stateGroup text{fill:rgb(255, 255, 255);stroke:none;font-size:10px;}#chatgpt-mermaid-\_r_2ft\_ g.stateGroup .state-title{font-weight:bolder;fill:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2ft\_ g.stateGroup rect{fill:rgb(26, 40, 62);stroke:rgb(31, 78, 148);}#chatgpt-mermaid-\_r_2ft\_ g.stateGroup line{stroke:rgba(255, 255, 255, 0.4980392156862745);stroke-width:1;}#chatgpt-mermaid-\_r_2ft\_ .transition{stroke:rgba(255, 255, 255, 0.4980392156862745);stroke-width:1;fill:none;}#chatgpt-mermaid-\_r_2ft\_ .stateGroup .composit{fill:transparent;border-bottom:1px;}#chatgpt-mermaid-\_r_2ft\_ .stateGroup .alt-composit{fill:#e0e0e0;border-bottom:1px;}#chatgpt-mermaid-\_r_2ft\_ .state-note{stroke:rgb(58, 132, 63);fill:rgba(255, 255, 255, 0.03137254901960784);}#chatgpt-mermaid-\_r_2ft\_ .state-note text{fill:rgb(255, 255, 255);stroke:none;font-size:10px;}#chatgpt-mermaid-\_r_2ft\_ .stateLabel .box{stroke:none;stroke-width:0;fill:rgb(26, 40, 62);opacity:0.5;}#chatgpt-mermaid-\_r_2ft\_ .edgeLabel .label rect{fill:rgb(26, 40, 62);opacity:0.5;}#chatgpt-mermaid-\_r_2ft\_ .edgeLabel{background-color:rgba(24, 24, 25, 1);text-align:center;}#chatgpt-mermaid-\_r_2ft\_ .edgeLabel p{background-color:rgba(24, 24, 25, 1);}#chatgpt-mermaid-\_r_2ft\_ .edgeLabel rect{opacity:0.5;background-color:rgba(24, 24, 25, 1);fill:rgba(24, 24, 25, 1);}#chatgpt-mermaid-\_r_2ft\_ .edgeLabel .label text{fill:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2ft\_ .label div .edgeLabel{color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2ft\_ .stateLabel text{fill:rgb(255, 255, 255);font-size:10px;font-weight:bold;}#chatgpt-mermaid-\_r_2ft\_ .node circle.state-start{fill:rgba(255, 255, 255, 0.4980392156862745);stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2ft\_ .node .fork-join{fill:rgba(255, 255, 255, 0.4980392156862745);stroke:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2ft\_ .node circle.state-end{fill:rgb(31, 78, 148);stroke:transparent;stroke-width:1.5;}#chatgpt-mermaid-\_r_2ft\_ .end-state-inner{fill:transparent;stroke-width:1.5;}#chatgpt-mermaid-\_r_2ft\_ .node rect{fill:rgb(26, 40, 62);stroke:rgb(31, 78, 148);stroke-width:1px;}#chatgpt-mermaid-\_r_2ft\_ .node polygon{fill:rgb(26, 40, 62);stroke:rgb(31, 78, 148);stroke-width:1px;}#chatgpt-mermaid-\_r_2ft\_ [id$="-barbEnd"]{fill:rgba(255, 255, 255, 0.4980392156862745);}#chatgpt-mermaid-\_r_2ft\_ .statediagram-cluster rect{fill:rgb(26, 40, 62);stroke:rgb(31, 78, 148);stroke-width:1px;}#chatgpt-mermaid-\_r_2ft\_ .cluster-label,#chatgpt-mermaid-\_r_2ft\_ .nodeLabel{color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2ft\_ .statediagram-cluster rect.outer{rx:5px;ry:5px;}#chatgpt-mermaid-\_r_2ft\_ .statediagram-state .divider{stroke:rgb(31, 78, 148);}#chatgpt-mermaid-\_r_2ft\_ .statediagram-state .title-state{rx:5px;ry:5px;}#chatgpt-mermaid-\_r_2ft\_ .statediagram-cluster.statediagram-cluster .inner{fill:transparent;}#chatgpt-mermaid-\_r_2ft\_ .statediagram-cluster.statediagram-cluster-alt .inner{fill:rgba(255, 255, 255, 0.03137254901960784);}#chatgpt-mermaid-\_r_2ft\_ .statediagram-cluster .inner{rx:0;ry:0;}#chatgpt-mermaid-\_r_2ft\_ .statediagram-state rect.basic{rx:5px;ry:5px;}#chatgpt-mermaid-\_r_2ft\_ .statediagram-state rect.divider{stroke-dasharray:10,10;fill:rgba(255, 255, 255, 0.03137254901960784);}#chatgpt-mermaid-\_r_2ft\_ .note-edge{stroke-dasharray:5;}#chatgpt-mermaid-\_r_2ft\_ .statediagram-note rect{fill:rgba(255, 255, 255, 0.03137254901960784);stroke:rgb(58, 132, 63);stroke-width:1px;rx:0;ry:0;}#chatgpt-mermaid-\_r_2ft\_ .statediagram-note rect{fill:rgba(255, 255, 255, 0.03137254901960784);stroke:rgb(58, 132, 63);stroke-width:1px;rx:0;ry:0;}#chatgpt-mermaid-\_r_2ft\_ .statediagram-note text{fill:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2ft\_ .statediagram-note .nodeLabel{color:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2ft\_ .statediagram .edgeLabel{color:red;}#chatgpt-mermaid-\_r_2ft\_ [id$="-dependencyStart"],#chatgpt-mermaid-\_r_2ft\_ [id$="-dependencyEnd"]{fill:rgba(255, 255, 255, 0.4980392156862745);stroke:rgba(255, 255, 255, 0.4980392156862745);stroke-width:1;}#chatgpt-mermaid-\_r_2ft\_ .statediagramTitleText{text-anchor:middle;font-size:18px;fill:rgb(255, 255, 255);}#chatgpt-mermaid-\_r_2ft\_ [data-look="neo"].statediagram-cluster rect{fill:rgb(26, 40, 62);stroke:url(#chatgpt-mermaid-\_r_2ft\_-gradient);stroke-width:1;}#chatgpt-mermaid-\_r_2ft\_ [data-look="neo"].statediagram-cluster rect.outer{rx:5px;ry:5px;filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2ft\_ .node .neo-node{stroke:rgb(31, 78, 148);}#chatgpt-mermaid-\_r_2ft\_ [data-look="neo"].node rect,#chatgpt-mermaid-\_r_2ft\_ [data-look="neo"].cluster rect,#chatgpt-mermaid-\_r_2ft\_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-\_r_2ft\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2ft\_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\_r_2ft\_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-\_r_2ft\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\_r_2ft\_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2ft\_ [data-look="neo"].node .neo-line path{stroke:rgb(31, 78, 148);filter:none;}#chatgpt-mermaid-\_r_2ft\_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-\_r_2ft\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2ft\_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\_r_2ft\_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-\_r_2ft\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2ft\_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\_r_2ft\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2ft\_ :root{--mermaid-font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;}SelectedIndexingReadyFailedRefreshRequiredExpiredDeletedSuccessful indexingExtraction or indexing errorRetryDocument modifiedRefreshUnattached for 24 hoursDrive disconnected

Conceptual document lifecycle; state labels do not necessarily represent literal database enum values.

Unattached documents expire after 24 hours. Disabling or disconnecting Google Drive triggers database cascade deletion of associated document and chunk records.

## **12. Architectural Strengths**

| Design decision             | Benefit                                                      |
| --------------------------- | ------------------------------------------------------------ |
| PostgreSQL with pgvector    | Unified relational and vector storage                        |
| Separate RAG pipelines      | Clear contextual and privacy boundaries                      |
| Hybrid retrieval strategies | Supports both targeted questions and comprehensive summaries |
| Content hashing             | Reduces redundant embedding operations                       |
| Bounded indexing            | Controls processing and resource consumption                 |
| Verified citations          | Improves response traceability                               |
| Pre-turn verification       | Improves document freshness and access enforcement           |
| Multi-turn action state     | Supports natural conversational workflows                    |
| Memory suppression          | Provides control over forgotten information                  |

## **13. Backend Source Code Reference**

| File                                   | Responsibility                             |
| -------------------------------------- | ------------------------------------------ |
| `services/embeddings.py`               | Gemini embedding generation                |
| `services/vector_store.py`             | Memory vector storage and retrieval        |
| `services/assistant/provider.py`       | Groq LLM configuration                     |
| `services/drive_sources.py`            | Google Drive source management             |
| `services/drive_indexing.py`           | Extraction, chunking and indexing          |
| `services/assistant/drive_evidence.py` | Document retrieval and citation validation |
| `services/assistant/action_state.py`   | Multi-turn action state management         |
| `api/routes/assistant.py`              | Assistant request orchestration            |
| `migrations/001_initial.sql`           | Initial database and memory schema         |
| `migrations/006_drive_sources.sql`     | Google Drive document and vector schema    |

All service paths are relative to `backend/app/`. Migration paths are relative to `backend/`.

## **14. Architecture at a Glance**

# **2**

Independent RAG pipelines

# **768**

Embedding dimensions

# **800**

Tokens per chunk

# **100**

Token overlap

# **6**

Top-K semantic retrieval

# **20**

Maximum sources per chat

# **16K**

Document context budget

# **24h**

Unattached document expiry

## **15. Conclusion**

Ring combines document intelligence, persistent conversation memory, and multi-turn action orchestration within a unified assistant architecture.

Its dual-pipeline RAG design provides document-grounded reasoning without sacrificing contextual personalization, while maintaining independent data boundaries and permission controls.

The combination of PostgreSQL, pgvector, Gemini embeddings, and Groq inference establishes a foundation for a context-aware AI assistant capable of retrieving, reasoning over, and acting on user information.

*Documentation scope: This document is based on the supplied code analysis. The architectural diagrams are conceptual representations of that analysis. The underlying local source files, runtime performance, and external action execution have not been independently verified.*