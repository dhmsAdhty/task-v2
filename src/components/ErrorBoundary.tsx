import { Component, type ErrorInfo, type ReactNode } from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import { RefreshIcon } from '@hugeicons/core-free-icons';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    message: '',
  };

  public static getDerivedStateFromError(error: Error): State {
    let readable = 'Terjadi kendala tak terduga pada aplikasi.';
    try {
      const parsed = JSON.parse(error.message);
      if (typeof parsed?.error === 'string') {
        if (parsed.error.toLowerCase().includes('quota exceeded')) {
          readable = 'Kuota harian database sedang penuh. Kuota akan direset besok.';
        } else if (parsed.error.toLowerCase().includes('permission')) {
          readable = 'Akses ke data ditolak. Pastikan Anda masuk dengan akun yang benar.';
        } else {
          readable = parsed.error;
        }
      }
    } catch {
      if (error.message && error.message.length < 180) {
        readable = error.message;
      }
    }
    return { hasError: true, message: readable };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('ErrorBoundary caught:', error, errorInfo);
  }

  private handleReload = () => {
    this.setState({ hasError: false, message: '' });
    window.location.reload();
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-[#F7F8FA] dark:bg-[#0C0F13] text-[#11151B] dark:text-[#EDF0F4]">
          <div className="w-full max-w-md bg-white dark:bg-[#14181E] border border-[#E2E6EC] dark:border-[#232A34] rounded-xl p-8">
            <h1 className="font-display text-xl font-bold tracking-tight mb-2">
              Tidak dapat memuat workspace
            </h1>
            <p className="text-sm text-[#5B6472] dark:text-[#9AA3B2] leading-relaxed mb-6">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#18564B] hover:bg-[#12433B] rounded-lg transition-colors whitespace-nowrap"
            >
              <HugeiconsIcon icon={RefreshIcon} size={16} strokeWidth={1.85} />
              Muat ulang halaman
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
