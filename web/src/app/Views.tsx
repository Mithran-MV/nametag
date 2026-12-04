import { useLive } from "../data.tsx";
import { Fleet, RefusalCheck } from "../Fleet.tsx";
import { ForAgents } from "../ForAgents.tsx";
import { Lookup } from "../Lookup.tsx";

/** The demo fleet, the live refusal and a lookup for any name. */
export function AgentsView() {
  const { status, actions } = useLive();
  const names = status?.fleet.map((a) => a.name) ?? [];
  return (
    <div className="view">
      <div className="view-head">
        <h1>Agents</h1>
        <p>Who the hook knows, what each one pays, and the one it turned away. Every record here is read from Sepolia when you open it.</p>
      </div>
      <Fleet status={status} actions={actions} />
      <RefusalCheck status={status} />
      <Lookup names={names} initial={names[0] ?? "steady.nametag.eth"} />
    </div>
  );
}

/** The MCP endpoint agents read before they trade. */
export function McpView() {
  const { status } = useLive();
  return (
    <div className="view">
      <div className="view-head">
        <h1>For agents</h1>
        <p>An agent can ask what it would pay before it sends a swap. Both tools are read-only and answer from Sepolia at call time.</p>
      </div>
      <ForAgents status={status} />
    </div>
  );
}
