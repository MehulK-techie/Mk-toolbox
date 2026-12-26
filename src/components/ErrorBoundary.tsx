import { Component, type ReactNode } from 'react';
import { RotateCw } from 'lucide-react';
import { logError } from '../lib/diag';
import { errMsg } from '../lib/format';
import { Button, CopyButton, Notice } from './ui';

/** Keeps a crash inside one tool: the rest of the app carries on. */
export class ErrorBoundary extends Component<{ name: string; children: ReactNode }, { error: unknown; tries: number }> {
  state = { error: null as unknown, tries: 0 };

  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? new Error('Unknown error') };
  }

  componentDidCatch(error: unknown) {
    logError(`tool.${this.props.name}`, error);
  }

  render() {
    const { error, tries } = this.state;
    if (error === null) return <ErrorScope key={tries}>{this.props.children}</ErrorScope>;
    const chunk = /dynamically imported module|Importing a module script failed/i.test(errMsg(error));
    return (
      <div className="flex flex-1 items-center justify-center p-6" data-testid="tool-crash">
        <div className="w-full max-w-md">
          <Notice
            title={`${this.props.name} stopped working`}
            actions={
              <>
                <Button variant="primary" icon={<RotateCw className="size-3.5" />} onClick={() => (chunk ? location.reload() : this.setState({ error: null, tries: tries + 1 }))}>
                  {chunk ? 'Reload app' : 'Try again'}
                </Button>
                <CopyButton text={`${this.props.name}: ${errMsg(error)}`} label="Copy details" size="md" variant="ghost" />
              </>
            }
          >
            Your files are untouched and the other tools still work. If it happens again, the details are in Settings, Diagnostics.
          </Notice>
        </div>
      </div>
    );
  }
}

const ErrorScope = ({ children }: { children: ReactNode }) => <>{children}</>;
