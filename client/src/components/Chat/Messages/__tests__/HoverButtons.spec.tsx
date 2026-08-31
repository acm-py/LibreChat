import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { RecoilRoot, type MutableSnapshot } from 'recoil';
import { render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  ContentTypes,
  EModelEndpoint,
  type TConversation,
  type TMessage,
} from 'librechat-data-provider';
import { hasCopyableText } from '~/hooks/Messages/useCopyToClipboard';
import HoverButtons from '~/components/Chat/Messages/HoverButtons';
import store from '~/store';

const mockShowToast = jest.fn();

jest.mock('@librechat/client', () => ({
  ...jest.requireActual('@librechat/client'),
  useToastContext: () => ({ showToast: mockShowToast }),
}));

const conversation = {
  conversationId: 'convo-1',
  endpoint: EModelEndpoint.agents,
  title: 'Test',
} as TConversation;

const userMessage = {
  messageId: 'user-1',
  conversationId: 'convo-1',
  parentMessageId: null,
  isCreatedByUser: true,
  text: 'tell me a long story',
} as TMessage;

type HoverButtonsRenderOptions = {
  isSubmitting: boolean;
  message?: TMessage;
  conversation?: TConversation;
  isLast?: boolean;
  latestMessageId?: string;
  getCanCopy?: () => boolean;
  handleFeedback?: () => void;
  deleteMessage?: () => Promise<void>;
  isDeletingMessage?: boolean;
};

function HoverButtonsSubject({
  isSubmitting,
  message = userMessage,
  conversation: targetConversation = conversation,
  isLast = false,
  latestMessageId = 'assistant-1',
  getCanCopy,
  handleFeedback,
  deleteMessage = jest.fn().mockResolvedValue(undefined),
  isDeletingMessage = false,
}: HoverButtonsRenderOptions) {
  const canCopy =
    getCanCopy ?? (() => hasCopyableText({ text: message.text, content: message.content }));

  return (
    <HoverButtons
      index={0}
      isLast={isLast}
      isEditing={false}
      message={message}
      conversation={targetConversation}
      isSubmitting={isSubmitting}
      enterEdit={jest.fn()}
      regenerate={jest.fn()}
      handleContinue={jest.fn()}
      copyToClipboard={jest.fn()}
      getCanCopy={canCopy}
      latestMessageId={latestMessageId}
      handleFeedback={handleFeedback}
      deleteMessage={deleteMessage}
      isDeletingMessage={isDeletingMessage}
    />
  );
}

function renderHoverButtons(options: HoverButtonsRenderOptions) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  const initializeState = ({ set }: MutableSnapshot) => set(store.textToSpeech, false);

  let currentOptions = options;
  const renderSubject = () => (
    <QueryClientProvider client={queryClient}>
      <RecoilRoot initializeState={initializeState}>
        <MemoryRouter>
          <HoverButtonsSubject {...currentOptions} />
        </MemoryRouter>
      </RecoilRoot>
    </QueryClientProvider>
  );
  const result = render(renderSubject());

  return {
    ...result,
    rerenderOptions: (overrides: Partial<HoverButtonsRenderOptions>) => {
      currentOptions = { ...currentOptions, ...overrides };
      result.rerender(renderSubject());
    },
  };
}

describe('HoverButtons edit affordance', () => {
  it('keeps edit available on an earlier message while a generation is in flight', () => {
    const { container } = renderHoverButtons({ isSubmitting: true });
    const editButton = container.querySelector<HTMLButtonElement>(`#edit-${userMessage.messageId}`);

    expect(editButton).not.toBeNull();
    expect(editButton).toBeEnabled();
    expect(editButton).not.toHaveClass('pointer-events-none', 'opacity-0', '!opacity-0');
  });

  it('reveals on row hover once the generation settles', () => {
    const { container } = renderHoverButtons({ isSubmitting: false });
    const editButton = container.querySelector<HTMLButtonElement>(`#edit-${userMessage.messageId}`);

    expect(editButton).not.toBeNull();
    expect(editButton).toBeEnabled();
    expect(editButton).toHaveClass('group-hover:opacity-100');
    expect(editButton).not.toHaveClass('pointer-events-none', 'opacity-0', '!opacity-0');
  });

  it('offers no actions at all on the actively streaming assistant message', () => {
    const assistantMessage = {
      ...userMessage,
      messageId: 'assistant-1',
      isCreatedByUser: false,
      text: 'Partial response',
    } as TMessage;

    const { container } = renderHoverButtons({
      isSubmitting: true,
      message: assistantMessage,
      isLast: true,
      latestMessageId: assistantMessage.messageId,
    });

    /** Copying, forking or editing half a sentence all act on text that is about
     *  to change, so the response carries nothing until it settles. */
    expect(container.querySelector(`#edit-${assistantMessage.messageId}`)).toBeNull();
    expect(screen.queryByTestId('copy-response-button')).toBeNull();
    expect(container.querySelectorAll('button')).toHaveLength(0);
  });

  it('offers copy for an error response', () => {
    const errorMessage = {
      ...userMessage,
      messageId: 'assistant-error',
      isCreatedByUser: false,
      error: true,
      text: 'Tool execution failed',
    } as TMessage;

    renderHoverButtons({
      isSubmitting: false,
      message: errorMessage,
      isLast: true,
      latestMessageId: errorMessage.messageId,
    });

    expect(screen.getByTestId('copy-response-button')).toBeEnabled();
  });

  it('offers deletion for a settled message', () => {
    renderHoverButtons({ isSubmitting: false });

    expect(screen.getByRole('button', { name: 'com_ui_delete_message' })).toBeInTheDocument();
  });

  it('requires confirmation before deleting a message', async () => {
    const user = userEvent.setup();
    const deleteMessage = jest.fn().mockResolvedValue(undefined);

    renderHoverButtons({ isSubmitting: false, deleteMessage });

    await user.click(screen.getByRole('button', { name: 'com_ui_delete_message' }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('com_ui_delete_message_confirm')).toBeInTheDocument();
    expect(deleteMessage).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'com_ui_delete' }));

    await waitFor(() => expect(deleteMessage).toHaveBeenCalledTimes(1));
  });

  it('keeps the confirmation action named while deletion is pending', async () => {
    const user = userEvent.setup();
    const view = renderHoverButtons({ isSubmitting: false });

    await user.click(screen.getByRole('button', { name: 'com_ui_delete_message' }));
    view.rerenderOptions({ isDeletingMessage: true });

    const confirmButton = within(screen.getByRole('dialog')).getByRole('button', {
      name: 'com_ui_delete',
    });
    expect(confirmButton).toHaveAttribute('aria-label', 'com_ui_delete');
    expect(confirmButton).toHaveAttribute('aria-busy', 'true');
    expect(confirmButton).toBeDisabled();
  });

  it('reports a failed deletion without closing the confirmation dialog', async () => {
    const user = userEvent.setup();
    const deleteMessage = jest.fn().mockRejectedValue(new Error('delete failed'));

    renderHoverButtons({ isSubmitting: false, deleteMessage });

    await user.click(screen.getByRole('button', { name: 'com_ui_delete_message' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'com_ui_delete' }),
    );

    await waitFor(() =>
      expect(mockShowToast).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'com_ui_delete_message_error' }),
      ),
    );
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('disables copy when the response serializes to nothing', () => {
    const errorPartMessage = {
      ...userMessage,
      messageId: 'assistant-error-part',
      isCreatedByUser: false,
      error: true,
      text: '',
      content: [{ type: ContentTypes.ERROR, error: 'Deployment lookup failed' }],
    } as TMessage;

    renderHoverButtons({
      isSubmitting: false,
      message: errorPartMessage,
      isLast: true,
      latestMessageId: errorPartMessage.messageId,
    });

    expect(screen.getByTestId('copy-response-button')).toBeDisabled();
  });

  it('never inspects a response that is still streaming', () => {
    const streamingMessage = {
      ...userMessage,
      messageId: 'assistant-1',
      isCreatedByUser: false,
      text: 'partial resp',
    } as TMessage;
    const getCanCopy = jest.fn(() => true);

    renderHoverButtons({
      isSubmitting: true,
      message: streamingMessage,
      isLast: true,
      latestMessageId: streamingMessage.messageId,
      getCanCopy,
    });

    expect(screen.queryByTestId('copy-response-button')).toBeNull();
    expect(getCanCopy).not.toHaveBeenCalled();
  });

  it('keeps child-thread history readable without model-turn controls', () => {
    const assistantMessage = {
      ...userMessage,
      messageId: 'assistant-child',
      isCreatedByUser: false,
      text: 'Completed child result',
    } as TMessage;
    const childConversation = {
      ...conversation,
      conversationId: 'child-thread',
      subagentThread: {
        rootConversationId: 'parent-thread',
        parentConversationId: 'parent-thread',
        parentMessageId: 'parent-message',
        parentToolCallId: 'parent-tool-call',
        parentAgentId: 'parent-agent',
        subagentType: 'researcher',
        subagentKind: 'agent',
        depth: 1,
      },
    } as TConversation;

    const { container } = renderHoverButtons({
      isSubmitting: false,
      message: assistantMessage,
      conversation: childConversation,
      isLast: true,
      latestMessageId: assistantMessage.messageId,
    });

    expect(screen.getByTestId('copy-response-button')).toBeEnabled();
    expect(container.querySelector(`#edit-${assistantMessage.messageId}`)).toBeNull();
    expect(screen.queryByTestId('delete-message-button')).toBeNull();
    expect(screen.queryByTestId('regenerate-generation-button')).toBeNull();
    expect(screen.queryByTestId('continue-generation-button')).toBeNull();
  });
});

describe('HoverButtons feedback affordance', () => {
  const assistantMessage = {
    ...userMessage,
    messageId: 'assistant-1',
    isCreatedByUser: false,
    text: 'Here is the answer',
  } as TMessage;

  const renderSettledResponse = (handleFeedback?: () => void) =>
    renderHoverButtons({
      isSubmitting: false,
      message: assistantMessage,
      isLast: true,
      latestMessageId: 'assistant-2',
      handleFeedback,
    });

  it('offers feedback on a settled response when a handler is supplied', () => {
    renderSettledResponse(jest.fn());

    expect(screen.getByTitle('Love this')).toBeInTheDocument();
    expect(screen.getByTitle('Needs improvement')).toBeInTheDocument();
  });

  /** `useMessageActions` withholds the handler when `interface.feedback` is false, so
   *  this is how a deployment that disabled feedback reaches the action row. */
  it('hides feedback when no handler is supplied', () => {
    renderSettledResponse();

    expect(screen.queryByTitle('Love this')).toBeNull();
    expect(screen.queryByTitle('Needs improvement')).toBeNull();
    expect(screen.getByTestId('copy-response-button')).toBeInTheDocument();
  });
});
