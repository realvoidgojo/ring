"use client";

import { useEffect, useState, useRef } from "react";
import { Maximize2, Minimize2, Plus, Minus, MousePointer2, Trash2, Edit3, X } from "lucide-react";
import { deleteMemoryNode, updateMemoryNode } from "@/lib/api";
import { getRealUserId, MOCK_USER_ID } from "@/lib/user";

type Node = {
  id: string;
  label: string;
  group: string;
  x: number;
  y: number;
  color?: string;
  raw?: any;
};

type Edge = {
  source: string;
  target: string;
};

export function MemoryGraph({ 
  profile, 
  tasks = [], 
  typedNodes = [],
  onUpdate,
  onDelete
}: { 
  profile: any; 
  tasks?: any[]; 
  typedNodes?: any[];
  onUpdate?: () => void;
  onDelete?: () => void;
}) {
  const [nodes, setNodes] = useState<Node[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [transform, setTransform] = useState({ x: 0, y: 0, scale: 1 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [touchStartDist, setTouchStartDist] = useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [selectedNode, setSelectedNode] = useState<any | null>(null);
  const [editValue, setEditValue] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Basic data conversion from profile to graph
    const center = { x: 500, y: 500 };
    const newNodes: Node[] = [{ id: "user", label: "Me", group: "center", x: center.x, y: center.y }];
    const newEdges: Edge[] = [];

    const categories = [
      { key: "facts", label: "Facts", group: "FACTS", color: "#00b29c" },
      { key: "people", label: "People", group: "PERSON", color: "#ec4899" },
      { key: "projects", label: "Projects", group: "PROJECT", color: "#0ea5e9" },
      { key: "preferences", label: "Preferences", group: "PREFERENCE", color: "#10b981" },
      { key: "recurring_topics", label: "Topics", group: "TOPIC", color: "#f59e0b" },
      { key: "tasks", label: "Tasks", group: "COMMITMENT", color: "#3b82f6" },
      { key: "decisions", label: "Decisions", group: "DECISION", color: "#8b5cf6" },
    ];

    const radius = 300;

    categories.forEach((cat, i) => {
      const catId = `cat-${cat.key}`;
      const angle = (i * 2 * Math.PI) / categories.length;
      const cx = center.x + Math.cos(angle) * radius;
      const cy = center.y + Math.sin(angle) * radius;

      newNodes.push({ id: catId, label: cat.label, group: cat.group, x: cx, y: cy, color: cat.color });
      newEdges.push({ source: "user", target: catId });

      // Mix items from profile AND typedNodes
      let items: any[] = [];
      const typedForCat = typedNodes.filter(n => n.node_type === cat.group);
      
      const seenLabels = new Set();
      
      typedForCat.forEach(n => {
        items.push({ id: n.id, label: n.text, source: "pgvector", data: n });
        seenLabels.add(n.text.toLowerCase());
      });

      let profileItems = [];
      if (cat.key === "tasks") {
        profileItems = tasks.filter(t => t.status !== "done").map(t => ({ label: t.title, source: "db" }));
      } else {
        profileItems = (Array.isArray(profile[cat.key]) ? profile[cat.key] : []).map((p: any) => ({ label: typeof p === 'string' ? p : p.name || p.title || JSON.stringify(p), source: "db" }));

      }

      profileItems.forEach((pi: any) => {
        if (!seenLabels.has(pi.label.toLowerCase())) {
          items.push(pi);
          seenLabels.add(pi.label.toLowerCase());
        }
      });


      items.slice(0, 12).forEach((item: any, j: number) => {
        const itemId = item.id || `${catId}-item-${j}`;
        const itemLabel = item.label;

        const subRadius = 140;
        const subAngle = (j * 2 * Math.PI) / Math.min(items.length, 12) + angle;
        
        newNodes.push({
          id: itemId,
          label: itemLabel.length > 25 ? itemLabel.slice(0, 22) + "..." : itemLabel,
          group: "item",
          x: cx + Math.cos(subAngle) * subRadius,
          y: cy + Math.sin(subAngle) * subRadius,
          color: cat.color,
          raw: item.data // Store raw memory data for editing
        });
        newEdges.push({ source: catId, target: itemId });
      });
    });

    setNodes(newNodes);
    setEdges(newEdges);
  }, [profile, tasks, typedNodes]);

  const handleNodeClick = (node: any) => {
    if (node.raw) {
      setSelectedNode(node);
      setEditValue(node.raw.text);
    }
  };

  const handleDelete = async () => {
    if (!selectedNode?.raw?.id) return;
    if (!window.confirm("Delete this memory forever?")) return;
    
    try {
      const userId = await getRealUserId() || MOCK_USER_ID;
      await deleteMemoryNode(userId, selectedNode.raw.id);
      setSelectedNode(null);
      onDelete?.();
    } catch (err) {
      console.error("Delete failed", err);
    }
  };

  const handleUpdate = async () => {
    if (!selectedNode?.raw?.id) return;
    try {
      const userId = await getRealUserId() || MOCK_USER_ID;
      await updateMemoryNode(userId, selectedNode.raw.id, {
        summary: editValue,
        payload: selectedNode.raw.payload
      });
      setSelectedNode(null);
      onUpdate?.();
    } catch (err) {
      console.error("Update failed", err);
    }
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    setIsDragging(true);
    setDragStart({ x: e.clientX, y: e.clientY });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging) return;
    const dx = e.clientX - dragStart.x;
    const dy = e.clientY - dragStart.y;
    setTransform(prev => ({
      ...prev,
      x: prev.x + dx,
      y: prev.y + dy
    }));
    setDragStart({ x: e.clientX, y: e.clientY });
  };

  const handleMouseUp = () => {
    setIsDragging(false);
    setTouchStartDist(null);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 1) {
      setIsDragging(true);
      setDragStart({ x: e.touches[0].clientX, y: e.touches[0].clientY });
    } else if (e.touches.length === 2) {
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      setTouchStartDist(dist);
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 1 && isDragging) {
      const dx = e.touches[0].clientX - dragStart.x;
      const dy = e.touches[0].clientY - dragStart.y;
      setTransform(prev => ({
        ...prev,
        x: prev.x + dx,
        y: prev.y + dy
      }));
      setDragStart({ x: e.touches[0].clientX, y: e.touches[0].clientY });
    } else if (e.touches.length === 2 && touchStartDist) {
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      const delta = dist / touchStartDist;
      setTransform(prev => ({
        ...prev,
        scale: Math.max(0.2, Math.min(10, prev.scale * delta))
      }));
      setTouchStartDist(dist);
    }
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) {
        e.preventDefault();
      }
      const delta = e.deltaY > 0 ? 0.95 : 1.05;
      setTransform(prev => {
        const newScale = Math.max(0.2, Math.min(10, prev.scale * delta));
        return { ...prev, scale: newScale };
      });
    };

    container.addEventListener("wheel", onWheel, { passive: false });
    return () => container.removeEventListener("wheel", onWheel);
  }, []);

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().catch(err => {
        console.error(`Error attempting to enable full-screen mode: ${err.message}`);
      });
      setIsFullscreen(true);
    } else {
      document.exitFullscreen();
      setIsFullscreen(false);
    }
  };

  useEffect(() => {
    const handler = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", handler);
    return () => document.removeEventListener("fullscreenchange", handler);
  }, []);

  const zoom = (delta: number) => {
    setTransform(prev => {
      const newScale = Math.max(0.2, Math.min(10, prev.scale * delta));
      return { ...prev, scale: newScale };
    });
  };

  return (
    <div 
      ref={containerRef} 
      className={`relative w-full ${isFullscreen ? 'h-screen' : 'h-[500px] md:aspect-[16/10] md:h-auto'} bg-[#030303] rounded-[32px] md:rounded-[48px] overflow-hidden border border-white/5 shadow-2xl transition-all duration-700 group touch-none`}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleMouseUp}
      style={{ cursor: isDragging ? 'grabbing' : 'grab' }}
    >
      <div className="absolute top-6 left-6 md:top-10 md:left-10 z-10 pointer-events-none">
        <h2 className="text-xl md:text-2xl font-bold text-white tracking-tight flex items-center gap-3 md:gap-4">
           <div className="w-2.5 h-2.5 md:w-3 md:h-3 rounded-full bg-ringaccent animate-pulse shadow-[0_0_20px_#00b29c]" />
           Memory Graph
        </h2>
        <p className="text-[8px] md:text-[10px] text-zinc-500 mt-1.5 md:mt-2 uppercase tracking-[0.3em] font-bold opacity-60">Identity Mapping • Visual Context Engine</p>
      </div>

      {/* Controls Overlay */}
      <div className="absolute top-6 right-6 md:top-10 md:right-10 z-20 flex flex-col gap-2 md:gap-3">
        <button 
          onClick={toggleFullscreen}
          className="p-2.5 md:p-3 bg-white/5 hover:bg-white/10 backdrop-blur-xl border border-white/10 rounded-xl md:rounded-2xl text-zinc-400 hover:text-white transition-all active:scale-95"
          title="Toggle Fullscreen"
        >
          {isFullscreen ? <Minimize2 className="w-4 h-4 md:w-5 md:h-5" /> : <Maximize2 className="w-4 h-4 md:w-5 md:h-5" />}
        </button>
        <div className="flex flex-col bg-white/5 backdrop-blur-xl border border-white/10 rounded-xl md:rounded-2xl overflow-hidden">
          <button onClick={() => zoom(1.2)} className="p-2.5 md:p-3 hover:bg-white/10 text-zinc-400 hover:text-white transition-all border-b border-white/5"><Plus className="w-4 h-4 md:w-5 md:h-5" /></button>
          <button onClick={() => zoom(0.8)} className="p-2.5 md:p-3 hover:bg-white/10 text-zinc-400 hover:text-white transition-all"><Minus className="w-4 h-4 md:w-5 md:h-5" /></button>
        </div>
      </div>

      <svg 
        viewBox="0 0 1000 1000" 
        className="w-full h-full"
      >
        <g 
          style={{ 
            transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})`,
            transformOrigin: '500px 500px'
          }}
        >
          <defs>
            <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="6" result="blur" />
              <feComposite in="SourceGraphic" in2="blur" operator="over" />
            </filter>
          </defs>

          {edges.map((edge, i) => {
            const source = nodes.find(n => n.id === edge.source);
            const target = nodes.find(n => n.id === edge.target);
            if (!source || !target) return null;
            return (
              <line
                key={i}
                x1={source.x} y1={source.y}
                x2={target.x} y2={target.y}
                stroke={target.color || "white"}
                strokeOpacity={source.group === "center" ? "0.3" : "0.15"}
                strokeWidth={source.group === "center" ? "3" : "1.5"}
                className="transition-all duration-700"
              />
            );
          })}

          {nodes.map((node) => (
            <g 
              key={node.id} 
              className={`group/node ${node.raw ? 'cursor-pointer' : ''}`}
              onClick={() => handleNodeClick(node)}
            >
              <circle
                cx={node.x}
                cy={node.y}
                r={node.group === "center" ? 22 : node.group === "item" ? 6 : 14}
                fill={node.group === "center" ? "white" : node.color || "#0ea5e9"}
                fillOpacity={node.group === "item" ? "0.5" : "1"}
                className={`${node.group === "center" ? "animate-pulse" : ""} transition-all duration-300 group-hover/node:r-[130%] group-hover/node:fill-opacity-100`}
                filter={node.group !== "item" ? "url(#glow)" : ""}
              />
              <text
                x={node.x}
                y={node.y + (node.group === "item" ? 18 : 32)}
                textAnchor="middle"
                className={`fill-zinc-400 font-bold select-none pointer-events-none transition-all duration-300 group-hover/node:fill-white ${node.group === "item" ? "text-[8px] md:text-[10px] opacity-80" : "uppercase tracking-widest text-[10px] md:text-[12px]"}`}
              >
                {node.label}
              </text>
            </g>
          ))}
        </g>
      </svg>

      {/* Edit Modal */}
      {selectedNode && (
        <div className="absolute inset-0 bg-black/60 backdrop-blur-md z-50 flex items-center justify-center p-6">
          <div className="bg-[#111111] border border-white/10 rounded-[32px] p-8 w-full max-w-md shadow-2xl space-y-6">
            <div className="flex justify-between items-center">
              <div className="flex items-center gap-3">
                <div className="w-2 h-2 rounded-full" style={{ backgroundColor: selectedNode.color }} />
                <h3 className="text-lg font-bold text-white uppercase tracking-widest text-xs">Edit Memory</h3>
              </div>
              <button 
                onClick={() => setSelectedNode(null)}
                className="p-2 hover:bg-white/5 rounded-full text-zinc-500 hover:text-white transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2">
              <label className="text-[10px] font-bold text-zinc-500 uppercase tracking-widest ml-1">Memory Content</label>
              <textarea 
                value={editValue}
                onChange={(e) => setEditValue(e.target.value)}
                className="w-full bg-white/5 border border-white/10 rounded-2xl p-4 text-white text-sm focus:outline-none focus:border-ringaccent/50 min-h-[100px] resize-none"
              />
            </div>

            <div className="flex gap-3">
              <button 
                onClick={handleDelete}
                className="flex-1 px-6 py-3 bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 text-red-500 rounded-2xl text-xs font-bold uppercase tracking-widest transition-all flex items-center justify-center gap-2"
              >
                <Trash2 className="w-4 h-4" />
                Delete
              </button>
              <button 
                onClick={handleUpdate}
                className="flex-[2] px-6 py-3 bg-ringaccent text-black font-bold rounded-2xl text-xs uppercase tracking-widest hover:scale-[1.02] active:scale-[0.98] transition-all flex items-center justify-center gap-2"
              >
                <Edit3 className="w-4 h-4" />
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="absolute bottom-6 left-6 md:bottom-10 md:left-10 z-10 flex items-center gap-4 md:gap-6 bg-black/20 backdrop-blur-sm px-4 md:px-5 py-2 md:py-2.5 rounded-xl md:rounded-2xl border border-white/5 opacity-0 group-hover:opacity-100 transition-opacity duration-500 hidden md:flex">
         <div className="flex items-center gap-2 text-[8px] md:text-[10px] text-zinc-500 font-bold uppercase tracking-wider">
           <MousePointer2 className="w-3 h-3" /> <span className="text-zinc-600">Drag to</span> Pan
         </div>
         <div className="w-px h-3 bg-white/10" />
         <div className="flex items-center gap-2 text-[8px] md:text-[10px] text-zinc-500 font-bold uppercase tracking-wider">
           <span className="text-zinc-600">Pinch to</span> Zoom
         </div>
      </div>
    </div>
  );
}

