import React from 'react';
import { ReactFlow, Background, Controls, Position, MarkerType } from '@xyflow/react';
import { layout } from '../../../packages/domain/trace.ts';
import type { RecordData as R } from './api.ts';
export function PlanEditor({ members, update }: { members: R[]; update: (value: R[]) => void }) {
  const edges = members.flatMap((m) =>
    (m.needs ?? []).map((n: string) => ({
      source: n,
      target: m.key,
      id: n + '>' + m.key,
      markerEnd: { type: MarkerType.ArrowClosed },
    })),
  );
  const nodes = layout(
    members.map((m) => ({ id: m.key, label: m.name })),
    edges,
  ).map((n) => ({ ...n, sourcePosition: Position.Right, targetPosition: Position.Left }));
  return (
    <div style={{ height: 250 }}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        fitView
        nodesDraggable={false}
        onConnect={(edge) => {
          if (edge.source === edge.target) return;
          update(
            members.map((m) =>
              m.key === edge.target
                ? { ...m, needs: [...new Set([...(m.needs ?? []), edge.source])] }
                : m,
            ),
          );
        }}
        onEdgeDoubleClick={(_, e) =>
          update(
            members.map((m) =>
              m.key === e.target
                ? { ...m, needs: (m.needs ?? []).filter((k: string) => k !== e.source) }
                : m,
            ),
          )
        }
      >
        <Background />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
