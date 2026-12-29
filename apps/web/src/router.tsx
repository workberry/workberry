import { Outlet, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { AuthGate } from './components/AuthGate';
import { Shell } from './components/Shell';
import { ConfluencePage } from './pages/ConfluencePage';
import { DashboardPage } from './pages/DashboardPage';
import { PlanPage } from './pages/PlanPage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/SettingsPage';
import { SignInPage } from './pages/SignInPage';
import { TeamPage } from './pages/TeamPage';
import { TodayPage } from './pages/TodayPage';
import { WelcomePage } from './pages/WelcomePage';

const rootRoute = createRootRoute({
  component: () => <Outlet />,
});

/** The signed-in app: navigation shell, and a gate that sends people to sign-in or onboarding. */
const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app',
  component: () => (
    <AuthGate>
      <Shell>
        <Outlet />
      </Shell>
    </AuthGate>
  ),
});

export const todayRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/',
  component: TodayPage,
});

function positiveInt(raw: unknown): number | undefined {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function optionalString(raw: unknown): string | undefined {
  return typeof raw === 'string' && raw ? raw : undefined;
}

/** Which sprint and whose work; the planning screens share it, so moving between them keeps it. */
interface PlanSearch {
  sprint: number | undefined;
  /** An account id; the whole core team when absent. */
  who: string | undefined;
}

function planSearch(search: Record<string, unknown>): PlanSearch {
  return { sprint: positiveInt(search.sprint), who: optionalString(search.who) };
}

export const teamRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/team',
  component: TeamPage,
  validateSearch: (search: Record<string, unknown>): { sprint: number | undefined } => ({ sprint: positiveInt(search.sprint) }),
});

export const dashboardRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/dashboard',
  component: DashboardPage,
  validateSearch: (search: Record<string, unknown>): PlanSearch => planSearch(search),
});

export const PLAN_TABS = ['timeline', 'tree', 'time-off'] as const;
export type PlanTab = (typeof PLAN_TABS)[number];

export const planRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/plan',
  component: PlanPage,
  validateSearch: (search: Record<string, unknown>): PlanSearch & { tab: PlanTab; type: string | undefined; check: string | undefined } => ({
    ...planSearch(search),
    tab: PLAN_TABS.find((t) => t === search.tab) ?? 'timeline',
    type: optionalString(search.type),
    check: optionalString(search.check),
  }),
});

export const confluenceRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/confluence',
  component: ConfluencePage,
});

export const reportsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/reports',
  component: ReportsPage,
  validateSearch: (search: Record<string, unknown>): { tab: 'bugs' | 'time'; person: string | undefined; sprint: number | undefined } => ({
    tab: search.tab === 'time' ? 'time' : 'bugs',
    person: optionalString(search.person),
    sprint: positiveInt(search.sprint),
  }),
});

export const settingsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/settings',
  component: SettingsPage,
});

// Pages outside the shell.
export const signInRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/sign-in',
  component: SignInPage,
  validateSearch: (search: Record<string, unknown>): { returnTo: string | undefined; error: string | undefined } => ({
    returnTo: optionalString(search.returnTo),
    error: optionalString(search.error),
  }),
});

export const GUIDE_STEPS = ['project', 'people', 'day', 'extras'] as const;
export type GuideStep = (typeof GUIDE_STEPS)[number];

export const welcomeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/welcome',
  component: WelcomePage,
  validateSearch: (search: Record<string, unknown>): { step?: GuideStep } => {
    const step = GUIDE_STEPS.find((s) => s === search.step);
    return step ? { step } : {};
  },
});

const routeTree = rootRoute.addChildren([appRoute.addChildren([todayRoute, dashboardRoute, planRoute, teamRoute, confluenceRoute, reportsRoute, settingsRoute]), signInRoute, welcomeRoute]);

export const router = createRouter({ routeTree, defaultPreload: 'intent' });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
