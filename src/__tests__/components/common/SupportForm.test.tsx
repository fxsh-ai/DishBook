import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SupportForm } from '../../../components/common/SupportForm';

describe('SupportForm', () => {
  it('renders all 3 categories and switches email label between optional and required while keeping typed input', async () => {
    const user = userEvent.setup();
    render(<SupportForm onSubmit={vi.fn(async () => undefined)} onDone={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'Bug' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Idea' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Help' })).toBeInTheDocument();
    expect(screen.getByLabelText('Email (optional)')).toBeInTheDocument();

    const messageBox = screen.getByLabelText('What went wrong');
    await user.type(messageBox, 'Draft message stays');
    await user.type(screen.getByLabelText('Email (optional)'), 'ada@example.com');

    await user.click(screen.getByRole('button', { name: 'Help' }));
    expect(screen.getByLabelText('Email (required)')).toHaveValue('ada@example.com');
    expect(screen.getByLabelText('How can we help')).toHaveValue('Draft message stays');

    await user.click(screen.getByRole('button', { name: 'Idea' }));
    expect(screen.getByLabelText('Email (optional)')).toHaveValue('ada@example.com');
    expect(screen.getByLabelText('Your idea')).toHaveValue('Draft message stays');
  });

  it('requires email for support category and does not call onSubmit when missing', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async () => undefined);
    render(<SupportForm initialCategory="support" onSubmit={onSubmit} onDone={vi.fn()} />);

    await user.type(screen.getByLabelText('How can we help'), 'Cannot sign in on my phone');
    await user.click(screen.getByRole('button', { name: 'Send message' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Add your email so we can reply');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('shows success state on submit and invokes onDone when Done is clicked', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async () => undefined);
    const onDone = vi.fn();

    render(
      <SupportForm
        initialCategory="support"
        defaultEmail="ada@example.com"
        onSubmit={onSubmit}
        onDone={onDone}
      />,
    );

    await user.type(screen.getByLabelText('How can we help'), 'Reset link expired');
    await user.click(screen.getByRole('button', { name: 'Send message' }));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        category: 'support',
        message: 'Reset link expired',
        email: 'ada@example.com',
      }),
    );

    const title = await screen.findByRole('heading', { name: 'Thanks, we got it' });
    expect(title).toHaveFocus();
    expect(screen.getByText("We'll reply to ada@example.com.")).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('displays thrown onSubmit error message in the alert', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async () => {
      throw new Error('Support is unavailable right now');
    });

    render(<SupportForm onSubmit={onSubmit} onDone={vi.fn()} />);

    await user.type(screen.getByLabelText('What went wrong'), 'The save button froze');
    await user.click(screen.getByRole('button', { name: 'Send report' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Support is unavailable right now');
  });
});
