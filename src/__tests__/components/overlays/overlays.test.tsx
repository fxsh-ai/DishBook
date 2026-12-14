/**
 * Overlay behavior: open and close, Escape, focus return, command palette picking, toast dismissal,
 * and the step sheet's reduced-motion path. Swipe-to-dismiss is Base UI's gesture math over real
 * layout, which jsdom does not have, so it is checked in the browser instead.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MotionConfig } from 'motion/react';
import { AlertDialog, Dialog } from '../../../components/overlays/Dialog';
import { Menu } from '../../../components/overlays/Menu';
import { Drawer } from '../../../components/overlays/Drawer';
import { Select } from '../../../components/overlays/Select';
import { Combobox, CommandPalette, type Command } from '../../../components/overlays/Combobox';
import { Toast, useToast } from '../../../components/overlays/Toast';
import { StepDrawer } from '../../../components/overlays/StepDrawer';
import { Field } from '../../../components/forms/Field';

describe('Dialog', () => {
  it('opens from the trigger, closes on Escape, and returns focus to the trigger', async () => {
    const user = userEvent.setup();
    render(
      <Dialog.Root>
        <Dialog.Trigger>Rename</Dialog.Trigger>
        <Dialog.Content>
          <Dialog.Title>Rename list</Dialog.Title>
          <Dialog.Actions><Dialog.Close>Cancel</Dialog.Close></Dialog.Actions>
        </Dialog.Content>
      </Dialog.Root>,
    );
    const trigger = screen.getByRole('button', { name: 'Rename' });
    await user.click(trigger);
    expect(await screen.findByRole('dialog', { name: 'Rename list' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it('alert dialog closes from its action button', async () => {
    const user = userEvent.setup();
    render(
      <AlertDialog.Root>
        <AlertDialog.Trigger>Delete</AlertDialog.Trigger>
        <AlertDialog.Content>
          <AlertDialog.Title>Delete this list?</AlertDialog.Title>
          <AlertDialog.Actions><AlertDialog.Close>Keep list</AlertDialog.Close></AlertDialog.Actions>
        </AlertDialog.Content>
      </AlertDialog.Root>,
    );
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('alertdialog', { name: 'Delete this list?' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep list' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
  });
});

describe('Dialog actions', () => {
  it('pairs cancel and confirm in one row, cancel leading, and a disabled confirm stays put without closing', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(
      <Dialog.Root defaultOpen>
        <Dialog.Content>
          <Dialog.Title>Rename list</Dialog.Title>
          <Dialog.Actions>
            <Dialog.Close>Cancel</Dialog.Close>
            <Dialog.Close disabled onClick={onSave}>Save</Dialog.Close>
          </Dialog.Actions>
        </Dialog.Content>
      </Dialog.Root>,
    );
    const cancel = await screen.findByRole('button', { name: 'Cancel' });
    const save = screen.getByRole('button', { name: 'Save' });
    expect(within(screen.getByRole('dialog')).getAllByRole('button')).toEqual([cancel, save]);
    expect(cancel.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(save).toBeDisabled();
    await user.click(save);
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Rename list' })).toBeInTheDocument();
  });
});

describe('Drawer', () => {
  it('closes on Escape and returns focus to the trigger', async () => {
    const user = userEvent.setup();
    render(
      <Drawer.Root>
        <Drawer.Trigger>Share</Drawer.Trigger>
        <Drawer.Content>
          <Drawer.Header><Drawer.Title>Share list</Drawer.Title></Drawer.Header>
          <Drawer.Body>Anyone with the link can view.</Drawer.Body>
        </Drawer.Content>
      </Drawer.Root>,
    );
    const trigger = screen.getByRole('button', { name: 'Share' });
    await user.click(trigger);
    expect(await screen.findByRole('dialog', { name: 'Share list' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  it('supports opt-in expandable detents with keyboard-accessible expand and collapse', async () => {
    const user = userEvent.setup();
    const onDetentChange = vi.fn();
    render(
      <Drawer.Root expandable onDetentChange={onDetentChange}>
        <Drawer.Trigger>Open details</Drawer.Trigger>
        <Drawer.Content>
          <Drawer.Header><Drawer.Title>Details</Drawer.Title></Drawer.Header>
          <Drawer.Body>More context.</Drawer.Body>
        </Drawer.Content>
      </Drawer.Root>,
    );
    await user.click(screen.getByRole('button', { name: 'Open details' }));
    const dialog = await screen.findByRole('dialog', { name: 'Details' });
    expect(dialog).toHaveAttribute('data-expandable', '');
    expect(dialog).toHaveAttribute('data-detent', 'default');

    const expand = screen.getByRole('button', { name: 'Expand sheet' });
    expand.focus();
    await user.keyboard('{Enter}');
    expect(dialog).toHaveAttribute('data-detent', 'full');
    expect(onDetentChange).toHaveBeenLastCalledWith('full');

    const collapse = screen.getByRole('button', { name: 'Collapse sheet' });
    await user.click(collapse);
    expect(dialog).toHaveAttribute('data-detent', 'default');
    expect(onDetentChange).toHaveBeenLastCalledWith('default');
  });
});

describe('Menu', () => {
  it('runs the picked item and closes', async () => {
    const user = userEvent.setup();
    const onRename = vi.fn();
    render(
      <Menu.Root>
        <Menu.Trigger>Actions</Menu.Trigger>
        <Menu.Content>
          <Menu.Item onClick={onRename}>Rename</Menu.Item>
          <Menu.Item>Share</Menu.Item>
        </Menu.Content>
      </Menu.Root>,
    );
    await user.click(screen.getByRole('button', { name: 'Actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    expect(onRename).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
  });
});

describe('Select', () => {
  it('reports the picked option', async () => {
    const user = userEvent.setup();
    function Harness() {
      const [value, setValue] = useState<'name' | 'size' | null>('name');
      return (
        <Select
          aria-label="Sort by"
          options={[{ value: 'name', label: 'Name' }, { value: 'size', label: 'Size' }]}
          value={value}
          onValueChange={setValue}
          placeholder="Choose"
        />
      );
    }
    render(<Harness />);
    const trigger = screen.getByRole('combobox', { name: 'Sort by' });
    expect(trigger).toHaveTextContent('Name');
    await user.click(trigger);
    await user.click(await screen.findByRole('option', { name: 'Size' }));
    await waitFor(() => expect(trigger).toHaveTextContent('Size'));
  });

  it('does not open when disabled, and takes name and className', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <form>
        <Select aria-label="Sort by" options={[{ value: 'name', label: 'Name' }]} value="name" onValueChange={onValueChange} placeholder="Choose" name="sort" className="extra" disabled />
      </form>,
    );
    const trigger = screen.getByRole('combobox', { name: 'Sort by' });
    expect(trigger).toHaveClass('ov-field', 'extra');
    expect(trigger).toHaveAttribute('data-disabled');
    await user.click(trigger);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.getByDisplayValue('name')).toHaveAttribute('name', 'sort');
  });

  it('sits inside an invalid kit Field that styles its trigger', () => {
    render(
      <Field label="Sort by" error="Pick an order.">
        <Select options={[{ value: 'name', label: 'Name' }]} value={null} onValueChange={() => {}} placeholder="Choose" />
      </Field>,
    );
    const trigger = screen.getByRole('combobox', { name: 'Sort by' });
    // eslint-disable-next-line testing-library/no-node-access -- .kit-field is a non-accessible wrapper carrying data-invalid
    expect(trigger.closest('.kit-field')).toHaveAttribute('data-invalid');
    expect(trigger).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('CommandPalette', () => {
  it('filters as you type, then closes before running the picked command', async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    const commands: Command[] = [
      { id: 'rename', label: 'Rename', run: () => calls.push('run rename') },
      { id: 'delete', label: 'Delete', run: () => calls.push('run delete') },
    ];
    render(
      <CommandPalette
        open
        onOpenChange={(open) => calls.push(`open ${open}`)}
        commands={commands}
        label="Command palette"
        placeholder="Type a command"
        emptyText="No matching command"
      />,
    );
    await user.type(await screen.findByRole('combobox', { name: 'Type a command' }), 'del');
    await waitFor(() => expect(screen.queryByRole('option', { name: 'Rename' })).not.toBeInTheDocument());
    await user.keyboard('{Enter}');
    expect(calls).toEqual(['open false', 'run delete']);
  });

  it('shows the empty text when nothing matches', async () => {
    const user = userEvent.setup();
    render(
      <CommandPalette open onOpenChange={() => {}} commands={[{ id: 'a', label: 'Rename', run: () => {} }]} label="Commands" placeholder="Search" emptyText="No matching command" />,
    );
    await user.type(await screen.findByRole('combobox', { name: 'Search' }), 'zzz');
    expect(await screen.findByText('No matching command')).toBeInTheDocument();
  });
  it('marks a danger command so it reads as destructive, and others as default', async () => {
    const commands: Command[] = [
      { id: 'rename', label: 'Rename', run: () => {} },
      { id: 'delete', label: 'Delete all', tone: 'danger', run: () => {} },
    ];
    render(<CommandPalette open onOpenChange={() => {}} commands={commands} label="Commands" placeholder="Search" emptyText="None" />);
    expect(await screen.findByRole('option', { name: 'Delete all' })).toHaveAttribute('data-tone', 'danger');
    expect(screen.getByRole('option', { name: 'Rename' })).toHaveAttribute('data-tone', 'default');
  });
});

describe('Toast', () => {
  it('adds a toast and removes it from the Dismiss button', async () => {
    const user = userEvent.setup();
    function Trigger() {
      const toast = useToast();
      return <button type="button" onClick={() => toast.add({ title: 'Saved draft' })}>Save</button>;
    }
    render(<Toast.Provider timeout={0}><Trigger /></Toast.Provider>);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved draft')).toBeInTheDocument();
    // An untyped toast is text only: no status glyph.
    expect(screen.queryByTestId('toast-status-icon')).not.toBeInTheDocument();
    // Base UI keeps Close out of the accessibility tree until the stack is focused (F6) or hovered.
    await user.click(screen.getByLabelText('Dismiss'));
    await waitFor(() => expect(screen.queryByText('Saved draft')).not.toBeInTheDocument());
  });

  it('runs the action button and dismisses the toast', async () => {
    const user = userEvent.setup();
    const onUndo = vi.fn();
    function Trigger() {
      const toast = useToast();
      return <button type="button" onClick={() => toast.add({ title: 'Note archived', actionProps: { children: 'Undo', onClick: onUndo } })}>Archive</button>;
    }
    render(<Toast.Provider timeout={0}><Trigger /></Toast.Provider>);
    await user.click(screen.getByRole('button', { name: 'Archive' }));
    expect(await screen.findByText('Note archived')).toBeInTheDocument();
    await user.click(screen.getByText('Undo'));
    expect(onUndo).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByText('Note archived')).not.toBeInTheDocument());
  });

  it('renders no action button when the toast has none', async () => {
    const user = userEvent.setup();
    function Trigger() {
      const toast = useToast();
      return <button type="button" onClick={() => toast.add({ title: 'Saved' })}>Save</button>;
    }
    render(<Toast.Provider timeout={0}><Trigger /></Toast.Provider>);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved');
    // Only the trigger and the toast's own Dismiss button exist.
    expect(screen.getAllByRole('button', { hidden: true }).map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Save', 'Dismiss']);
  });
});

describe('StepDrawer', () => {
  function renderAtStep(step: string, reducedMotion: 'always' | 'never' = 'never') {
    return (
      <MotionConfig reducedMotion={reducedMotion}>
        <StepDrawer.Root open onOpenChange={() => {}}>
          <StepDrawer.Content step={step}>{step}</StepDrawer.Content>
        </StepDrawer.Root>
      </MotionConfig>
    );
  }

  it('blurs the entering step when motion is allowed', async () => {
    const { rerender } = render(renderAtStep('first'));
    await screen.findByText('first');
    rerender(renderAtStep('second'));
    // eslint-disable-next-line testing-library/no-node-access -- .kit-blur-crossfade__layer is a non-accessible motion wrapper
    expect(screen.getByText('second').closest('.kit-blur-crossfade__layer')).toHaveStyle({ filter: 'blur(6px)' });
  });

  it('fades without blur when the user prefers reduced motion', async () => {
    const { rerender } = render(renderAtStep('first', 'always'));
    await screen.findByText('first');
    rerender(renderAtStep('second', 'always'));
    // eslint-disable-next-line testing-library/no-node-access -- .kit-blur-crossfade__layer is a non-accessible motion wrapper
    const entering = screen.getByText('second').closest<HTMLElement>('.kit-blur-crossfade__layer');
    expect(entering?.style.filter ?? '').not.toContain('blur(6px)');
    expect(Number(entering?.style.opacity)).toBeLessThan(1);
  });
});

describe('Combobox', () => {
  it('marks the selected option even when the value is a fresh object with the same value', async () => {
    const user = userEvent.setup();
    render(
      <Combobox
        aria-label="Fruit"
        options={[{ value: 'apple', label: 'Apple' }, { value: 'pear', label: 'Pear' }]}
        value={{ value: 'pear', label: 'Pear' }}
        onValueChange={() => {}}
        placeholder="Pick a fruit"
        emptyText="No fruit"
      />,
    );
    await user.click(screen.getByRole('combobox', { name: 'Fruit' }));
    expect(await screen.findByRole('option', { name: 'Pear' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('option', { name: 'Apple' })).toHaveAttribute('aria-selected', 'false');
  });

  it('ignores typing when disabled', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <Combobox aria-label="Fruit" options={[{ value: 'apple', label: 'Apple' }]} value={null} onValueChange={onValueChange} placeholder="Pick a fruit" emptyText="No fruit" disabled />,
    );
    const input = screen.getByRole('combobox', { name: 'Fruit' });
    expect(input).toBeDisabled();
    // eslint-disable-next-line testing-library/no-node-access -- .ov-field is a non-accessible wrapper carrying data-disabled
    expect(input.closest('.ov-field')).toHaveAttribute('data-disabled');
    await user.type(input, 'app');
    expect(input).toHaveValue('');
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
  });

  it('takes className and submits its value under name', () => {
    render(
      <form data-testid="form">
        <Combobox aria-label="Fruit" options={[{ value: 'apple', label: 'Apple' }]} value={{ value: 'apple', label: 'Apple' }} onValueChange={() => {}} placeholder="Pick a fruit" emptyText="No fruit" name="fruit" className="extra" />
      </form>,
    );
    // eslint-disable-next-line testing-library/no-node-access -- .ov-field is a non-accessible wrapper carrying className
    expect(screen.getByRole('combobox', { name: 'Fruit' }).closest('.ov-field')).toHaveClass('extra');
    expect(new FormData(screen.getByTestId<HTMLFormElement>('form')).get('fruit')).toBe('apple');
  });
});

describe('disabled fields in a form', () => {
  it('Select and Combobox are left out of FormData when disabled', () => {
    render(
      <form data-testid="form">
        <Select aria-label="Sort by" options={[{ value: 'name', label: 'Name' }]} value="name" onValueChange={() => {}} placeholder="Choose" name="sort" disabled />
        <Combobox aria-label="Fruit" options={[{ value: 'apple', label: 'Apple' }]} value={{ value: 'apple', label: 'Apple' }} onValueChange={() => {}} placeholder="Pick a fruit" emptyText="No fruit" name="fruit" disabled />
      </form>,
    );
    const data = new FormData(screen.getByTestId<HTMLFormElement>('form'));
    expect(data.has('sort')).toBe(false);
    expect(data.has('fruit')).toBe(false);
  });
});
