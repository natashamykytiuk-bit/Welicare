// Regression test: if the PIN can't be loaded, PINEntryScreen must show
// "Try again" — not the number pad. Before the fix, a failed read left the
// stored PIN empty, so typing any PIN showed "No PIN has been set up for
// this account yet", which was wrong and alarming.

import { fireEvent, render, screen } from '@testing-library/react-native';
import PINEntryScreen from '../screens/PINEntryScreen';
import { callable, docSnap, firestore } from './mocks/firebase';

const props = {
  navigation: { navigate: jest.fn(), goBack: jest.fn(), replace: jest.fn(), reset: jest.fn() },
  route: { params: { destination: 'CaregiverMode' } },
};

describe('PINEntryScreen', () => {
  it('shows Try again instead of the number pad when the PIN fails to load', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    firestore.getDoc
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(docSnap({ pinHash: 'abc', fullName: 'Ann Smith' }));

    await render(<PINEntryScreen {...props} />);

    const retry = await screen.findByLabelText('Try again');
    expect(screen.queryByText('Enter your PIN')).toBeNull();
    expect(screen.queryByText(/No PIN has been set up/)).toBeNull();

    // Tapping Try again loads successfully and shows the PIN entry.
    await fireEvent.press(retry);
    expect(await screen.findByText('Enter your PIN')).toBeTruthy();
    spy.mockRestore();
  });

  // The PIN is checked by the verifyPin Cloud Function, never on the device.
  async function enterPin(digits) {
    for (const d of digits) await fireEvent.press(screen.getByLabelText(`Digit ${d}`));
  }

  it('sends the PIN to the server and goes on when it is right', async () => {
    firestore.getDoc.mockResolvedValueOnce(docSnap({ hasPin: true, fullName: 'Ann Smith' }));
    callable('verifyPin').mockResolvedValueOnce({ data: { ok: true } });
    await render(<PINEntryScreen {...props} />);
    await screen.findByText('Enter your PIN');
    await enterPin('1234');
    expect(callable('verifyPin')).toHaveBeenCalledWith({ pin: '1234' });
    expect(props.navigation.reset).toHaveBeenCalled();
  });

  it('says so when the server refuses more guesses', async () => {
    firestore.getDoc.mockResolvedValueOnce(docSnap({ hasPin: true, fullName: 'Ann Smith' }));
    callable('verifyPin').mockRejectedValueOnce({ code: 'functions/resource-exhausted' });
    await render(<PINEntryScreen {...props} />);
    await screen.findByText('Enter your PIN');
    await enterPin('1234');
    expect(await screen.findByText(/Too many incorrect attempts/)).toBeTruthy();
  });

  it("doesn't call a failed check a wrong PIN", async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    firestore.getDoc.mockResolvedValueOnce(docSnap({ hasPin: true, fullName: 'Ann Smith' }));
    callable('verifyPin').mockRejectedValueOnce({ code: 'functions/unavailable' });
    await render(<PINEntryScreen {...props} />);
    await screen.findByText('Enter your PIN');
    await enterPin('1234');
    expect(await screen.findByText(/Couldn't check your PIN/)).toBeTruthy();
    expect(screen.queryByText(/Incorrect PIN/)).toBeNull();
    spy.mockRestore();
  });
});
