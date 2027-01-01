import { track } from '@vercel/analytics';
import { measure, measureAuth, redact, rememberIntent } from './client';
import { observeEngagement } from './engagement';

jest.mock('@vercel/analytics', () => ({ track: jest.fn() }));

beforeEach(() => {
    process.env.NEXT_PUBLIC_BEHAVIOUR_ANALYTICS = 'true';
    jest.clearAllMocks();
    sessionStorage.clear();
});

afterEach(() => {
    delete process.env.NEXT_PUBLIC_BEHAVIOUR_ANALYTICS;
    jest.useRealTimers();
    jest.restoreAllMocks();
});

test('no events by default and a failing SDK cannot interrupt an action', () => {
    delete process.env.NEXT_PUBLIC_BEHAVIOUR_ANALYTICS;
    measure('form_opened');
    expect(track).not.toHaveBeenCalled();
    process.env.NEXT_PUBLIC_BEHAVIOUR_ANALYTICS = 'true';
    (track as jest.Mock).mockImplementationOnce(() => { throw new Error('blocked'); });
    expect(() => measure('form_started')).not.toThrow();
});

test('removes redirect targets and sensitive provider parameters, preserving attribution', () => {
    expect(redact({ url: '/login?returnUrl=private&providerId=id&utm_source=search#secret' })?.url)
        .toBe(location.origin + '/login?utm_source=search');
    expect(redact({ url: '/admin/analytics?days=7' })).toBeNull();
});

test('authentication must match the pending trek and can only return once', () => {
    rememberIntent('hampta-pass');
    measureAuth('auth_returned', 'sar-pass-trek');
    measureAuth('auth_returned', 'hampta-pass');
    measureAuth('auth_returned', 'hampta-pass');
    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith('auth_returned', { page: '/destinations/hampta-pass' });
});

test('pagehide, hidden time, idle intervals and repeated cleanup do not inflate time', () => {
    jest.useFakeTimers();
    jest.spyOn(document, 'hasFocus').mockReturnValue(true);
    const stop = observeEngagement('/destinations');
    jest.advanceTimersByTime(20000);
    window.dispatchEvent(new Event('pagehide'));
    jest.advanceTimersByTime(60000);
    window.dispatchEvent(new Event('pageshow'));
    jest.advanceTimersByTime(10000);
    stop();
    window.dispatchEvent(new Event('pagehide'));
    expect((track as jest.Mock).mock.calls).toEqual([
        ['active_time', { page: '/destinations', seconds: 20 }],
        ['active_time', { page: '/destinations', seconds: 10 }],
    ]);
    const cleanup = observeEngagement('/');
    jest.advanceTimersByTime(90000);
    cleanup();
    expect(track).toHaveBeenLastCalledWith('active_time', { page: '/', seconds: 30 });
});
