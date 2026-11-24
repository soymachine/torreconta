import { Component, type ReactNode } from 'react'
import { Link } from 'react-router-dom'

interface Props {
  /** Al cambiar (p. ej. la ruta), se olvida el error y se vuelve a intentar. */
  resetKey: string
  children: ReactNode
}

interface State {
  error: Error | null
  key: string
}

/** Si una pantalla falla, muestra un aviso en lugar de dejar la app en blanco. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, key: this.props.resetKey }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null
  }

  componentDidCatch(error: Error) {
    console.error(error)
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div role="alert" className="mx-auto max-w-xl rounded-lg border border-red-200 bg-red-50 p-6 text-sm text-red-900">
        <p className="font-semibold">Algo ha fallado en esta pantalla.</p>
        <p className="mt-1 text-red-800">{this.state.error.message}</p>
        <p className="mt-3 text-red-800">Tus datos no se han perdido. Puedes ir a otra sección desde el menú.</p>
        <Link to="/" className="mt-4 inline-block rounded-md bg-white px-3 py-2 font-medium text-slate-800 shadow-xs ring-1 ring-slate-200 hover:bg-slate-50">
          Volver al panel
        </Link>
      </div>
    )
  }
}
