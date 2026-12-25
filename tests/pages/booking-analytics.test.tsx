import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { track } from '@vercel/analytics';
import BookingModal from '@/components/modals/booking/BookingModal';

jest.mock('@vercel/analytics', () => ({ track: jest.fn() }));
jest.mock('@/context/AuthContext', () => {
    // AuthProvider memoizes the user for the lifetime of a session.
    const user = { email: 'example@example.com', user_metadata: { full_name: 'Test Traveller' } };
    return { useAuth: () => ({ user }) };
});

afterEach(() => {
    delete process.env.NEXT_PUBLIC_BEHAVIOUR_ANALYTICS;
    jest.resetAllMocks();
});

test('prefill is not user input and a blocked analytics SDK cannot prevent validation or booking', async () => {
    process.env.NEXT_PUBLIC_BEHAVIOUR_ANALYTICS = 'true';
    (track as jest.Mock).mockImplementation(() => { throw new Error('blocked'); });
    const submit = jest.fn().mockResolvedValue(true);
    const close = jest.fn();
    const { container } = render(<BookingModal isOpen trekTitle="Hampta Pass" onClose={close} onSubmit={submit} />);
    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith('form_opened', {});
    fireEvent.click(screen.getByRole('button', { name: 'Check Availability' }));
    await waitFor(() => expect(track).toHaveBeenCalledWith('invalid_phone', {}));
    expect(submit).not.toHaveBeenCalled();
    fireEvent.change(screen.getByPlaceholderText('98765 43210'), { target: { value: '9876543210' } });
    fireEvent.change(container.querySelector('input[type=date]')!, { target: { value: '2099-01-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Check Availability' }));
    await screen.findByText('Request Received!');
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ phone: '9876543210', date: '2099-01-01' }));
    expect((track as jest.Mock).mock.calls.filter(([key]) => key === 'form_started')).toHaveLength(1);
    expect(JSON.stringify((track as jest.Mock).mock.calls)).not.toMatch(/987654|Test Traveller|example.com|2099/);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(close).toHaveBeenCalledTimes(1);
    expect(track).not.toHaveBeenCalledWith('form_closed', {});
});
