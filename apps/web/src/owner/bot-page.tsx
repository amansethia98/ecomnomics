import "./owner.css";
import type { BotState } from "./bot-mark";
import { EcomBot } from "./bot-mark";

const STATES: BotState[] = ["asleep", "waking", "working", "idle"];
const SIZES = ["xs", "sm", "md", "lg"] as const;

/** Dev-only page: every state of the Ecomnomics bot at every size. No account, no API. */
export default function OwnerBotPage() {
  return (
    <div className="ecomnomics min-h-svh p-8" data-theme="light">
      <h1 className="mb-6 text-heading3 font-medium">Ecomnomics bot</h1>
      <div className="owner-card inline-flex flex-col gap-6" data-testid="bot-states">
        {STATES.map((state) => (
          <div key={state} className="flex items-end gap-8">
            <p className="w-20 text-body">{state}</p>
            {SIZES.map((size) => (
              <div key={size} className="flex flex-col items-center gap-1">
                <EcomBot state={state} size={size} label={`${state} ${size}`} />
                <span className="text-body-sm text-muted-foreground">{size}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
