import "./owner.css";
import { LoadingPanel, OwnerLoading } from "./blocks/loader";
import type { BotState } from "./bot-mark";
import { EcomBot } from "./bot-mark";

const STATES: BotState[] = ["asleep", "waking", "working", "idle"];
const SIZES = ["xs", "sm", "md", "lg", "xl"] as const;

/** Dev-only page: every state of the Ecomnomics bot at every size, and the bot in its loader well. No account, no API. */
export default function OwnerBotPage() {
  return (
    <div className="ecomnomics min-h-svh p-8" data-theme="light">
      <h1 className="mb-6 text-heading3 font-medium">Ecomnomics bot</h1>
      <div className="inline-flex flex-col gap-6" data-testid="bot-states">
        <div className="owner-card inline-flex flex-col gap-6">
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
        <div className="max-w-xl" data-testid="bot-well-demo">
          <p className="mb-2 text-body-sm text-muted-foreground">
            In the loader: a frosted well inside the skeleton panel
          </p>
          <OwnerLoading skeleton={<LoadingPanel />} />
        </div>
      </div>
    </div>
  );
}
