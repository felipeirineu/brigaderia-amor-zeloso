import { roleLabel } from '../../role-label';
import { nameInitials } from '../../../shared/initials';
import { Button } from '../../components/Button';
import { useEffect, useState, useRef, type Ref } from 'react';
import { useLocation } from 'react-router-dom';
import {
  CircleUserRound,
  Camera,
  CircleHelp,
  Compass,
  LogOut,
  X,
  Settings,
} from 'lucide-react';
import { fortalezaDay } from '../../../shared/workday';
import { StaffAvatar, useField } from '../field/FieldContext';
const titles: Record<string, string> = {
  '': 'Hoje',
  pedidos: 'Pedidos',
  clientes: 'Clientes',
  produtos: 'Produtos',
  mais: 'Mais',
  financeiro: 'Financeiro',
  agenda: 'Agenda',
  ajuda: 'Ajuda',
  preferencias: 'Preferências',
  novidades: 'Novidades',
  sugestoes: 'Sugestões e problemas',
  recebidas: 'Recebidas',
  kits: 'Kits',
  recorrentes: 'Pedidos padrão',
  deslocamentos: 'Corridas',
  despesas: 'Despesas e fluxo',
  estoque: 'Estoque',
  'pronta-entrega': 'Pronta-entrega',
  relatorios: 'Relatórios',
  lembretes: 'Lembretes',
  visitas: 'Visitas',
  prospeccao: 'Prospecção',
  fichas: 'Fichas técnicas',
  insumos: 'Insumos',
  compras: 'Compras',
  backup: 'Backup',
  empresa: 'Empresa',
  acessos: 'Acessos',
  mensagens: 'Mensagens',
  'importar-clientes': 'Importar clientes',
  'importar-cadastro': 'Importar cadastro',
};
export function CompactHeader({
  role,
  developer = false,
  online,
  operations,
  calendarSlot,
  desktop = false,
  ownerAccess,
  onLogout,
}: {
  role: string;
  developer?: boolean;
  online: boolean;
  operations: boolean;
  desktop?: boolean;
  calendarSlot?: Ref<HTMLSpanElement>;
  ownerAccess?: boolean;
  onLogout: () => void;
}) {
  const [workday, setWorkday] = useState(fortalezaDay);
  useEffect(() => {
    const receive = (e: Event) => setWorkday((e as CustomEvent<string>).detail);
    window.addEventListener('workday-change', receive);
    return () => window.removeEventListener('workday-change', receive);
  }, []);
  const menu = useRef<HTMLDialogElement>(null),
    trigger = useRef<HTMLButtonElement>(null),
    field = useField(),
    location = useLocation(),
    segment = location.pathname.split('/')[2] ?? '',
    title =
      segment === 'pedidos' && location.search.includes('novo')
        ? 'Novo pedido'
        : !segment && workday !== fortalezaDay()
          ? 'Agenda'
          : (titles[segment] ?? 'Gestão'),
    own = field?.data?.staff.find((s) => s.id === field.data!.user_id),
    name = own?.version ? own.display_name : 'Meu perfil',
    initials = own?.version ? nameInitials(own.display_name) : '';
  return (
    <>
      <header
        className={'compact-header' + (segment ? '' : ' compact-header--home')}
        aria-label="Cabeçalho da gestão"
      >
        <Button
          to="/gestao"
          aria-label="Início da gestão Amor Zeloso"
          variant="ghost"
        >
          <img src="/brand/logo.webp" alt="" width={32} height={32} />
        </Button>
        <strong
          className="compact-title"
          role={operations && !segment ? 'heading' : undefined}
          aria-level={operations && !segment ? 1 : undefined}
        >
          {title}
        </strong>
        {desktop && (
          <time className="desktop-header-date" dateTime={workday}>
            {new Intl.DateTimeFormat('pt-BR', {
              timeZone: 'America/Fortaleza',
              weekday: 'long',
              day: 'numeric',
              month: 'long',
            }).format(new Date(workday + 'T12:00Z'))}
          </time>
        )}
        <span id="mobile-header-actions" />
        {desktop && (
          <>
            <span className="desktop-calendar-slot" ref={calendarSlot} />
            <Button
              className="desktop-header-help"
              to="/gestao/ajuda"
              aria-label="Ajuda da gestão"
              variant="tonal"
              icon={<CircleHelp size={20} aria-hidden="true" />}
            />
          </>
        )}
        <Button
          ref={trigger}
          className="profile-menu-trigger"
          data-tour="profile"
          aria-label={'Abrir menu de ' + name}
          onClick={() => menu.current?.showModal()}
        >
          {own?.has_photo ? (
            <StaffAvatar id={own.id} />
          ) : initials ? (
            <span className="profile-initials" aria-hidden="true">
              {initials}
            </span>
          ) : (
            <CircleUserRound size={24} aria-hidden="true" />
          )}
        </Button>
      </header>
      <dialog
        ref={menu}
        className="help-sheet profile-menu"
        aria-label="Menu da gestão"
        onClose={() => trigger.current?.focus()}
      >
        <div className="sheet-body">
          <div className="profile-menu-heading">
            <h2>{name}</h2>
            <Button
              aria-label="Fechar menu"
              variant="ghost"
              onClick={() => menu.current?.close()}
            >
              <X size={20} aria-hidden="true" />
            </Button>
          </div>
          <p>{roleLabel(role, developer)}</p>
          <Button
            to="/gestao/preferencias"
            className="profile-menu-item"
            icon={<Settings size={20} aria-hidden="true" />}
            variant="ghost"
            onClick={() => menu.current?.close()}
          >
            Nome de exibição e preferências
          </Button>
          {field?.data?.profile_photos_ready && (
            <Button
              to="/gestao/preferencias#foto-perfil"
              className="profile-menu-item"
              icon={<Camera size={20} aria-hidden="true" />}
              variant="ghost"
              onClick={() => menu.current?.close()}
            >
              Trocar foto
            </Button>
          )}
          {operations && online && (
            <Button
              className="profile-menu-item"
              variant="ghost"
              icon={<Compass size={20} aria-hidden="true" />}
              onClick={() => {
                menu.current?.close();
                window.dispatchEvent(new Event('start-tour'));
              }}
            >
              Conhecer o app
            </Button>
          )}
          <Button
            className="profile-menu-item"
            icon={<CircleHelp size={20} aria-hidden="true" />}
            to="/gestao/ajuda"
            onClick={() => menu.current?.close()}
            variant="ghost"
          >
            Ajuda
          </Button>
          {desktop && ownerAccess && (
            <Button
              className="profile-menu-item desktop-profile-access"
              icon={<Settings size={20} aria-hidden="true" />}
              to="/gestao/acessos"
              onClick={() => menu.current?.close()}
              variant="ghost"
            >
              Acessos
            </Button>
          )}
          <Button
            className="profile-menu-item"
            variant="danger"
            icon={<LogOut size={20} aria-hidden="true" />}
            disabled={!online}
            onClick={() => {
              menu.current?.close();
              onLogout();
            }}
          >
            Sair
          </Button>
        </div>
      </dialog>
    </>
  );
}
