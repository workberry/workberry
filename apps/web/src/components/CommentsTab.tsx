/** A ticket's comments, read live from Jira, with a plain-text reply box. */
import type { Comment } from '@workberry/api-client';
import clsx from 'clsx';
import type { KeyboardEvent } from 'react';
import { useComments, useMembers, usePostComment } from '../api';
import { commentDraftKey, useDraft } from '../lib/drafts';
import { relativeTime } from '../lib/format';
import { LoadError } from './LoadError';
import { errorMessage, useToast } from './Toast';

export function CommentsTab({ issueKey }: { issueKey: string }) {
  const comments = useComments(issueKey);
  const members = useMembers();
  const post = usePostComment();
  const toast = useToast();
  const [text = '', setText] = useDraft<string>(commentDraftKey(issueKey));

  const send = async () => {
    const trimmed = text.trim();
    if (!trimmed || post.isPending) return;
    try {
      // Awaited rather than a mutate callback, which would not run if this tab closes meanwhile.
      await post.mutateAsync({ key: issueKey, text: trimmed });
      setText(undefined);
      toast.push('success', `Comment posted on ${issueKey}`);
    } catch (error) {
      toast.push('error', 'Could not post the comment', errorMessage(error));
    }
  };

  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void send();
    }
  };

  const names = members.data?.map((m) => m.displayName) ?? [];

  return (
    <div className="space-y-3">
      <LoadError query={comments} what="the comments" />
      {!comments.data ? (
        comments.isPending && <p className="py-3 text-sm text-slate-400">Loading comments from Jira…</p>
      ) : comments.data.length === 0 ? (
        <p className="text-sm text-slate-400 italic">No comments yet.</p>
      ) : (
        <ul className="space-y-3">
          {comments.data.map((c) => (
            <CommentItem key={c.id} comment={c} />
          ))}
        </ul>
      )}

      <div className="rounded-md border border-slate-200 bg-white p-2">
        <textarea
          className="w-full resize-y border-0 p-1 text-base focus:outline-none sm:text-sm"
          rows={3}
          placeholder={`Reply… (@Name mentions a teammate${names.length ? `: ${names.slice(0, 3).join(', ')}` : ''})`}
          value={text}
          onChange={(e) => setText(e.target.value || undefined)}
          onKeyDown={onKey}
          disabled={post.isPending}
        />
        <div className="flex items-center justify-end gap-2 border-t sm:justify-between border-slate-100 pt-2">
          <span className="hidden text-[11px] text-slate-400 sm:inline">
            Blank line = paragraph · <span className="font-mono">- </span>bullets · <span className="kbd">⌘</span>+<span className="kbd">Enter</span> posts
          </span>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void send()} disabled={!text.trim() || post.isPending}>
            {post.isPending ? 'Posting…' : 'Post comment'}
          </button>
        </div>
      </div>
    </div>
  );
}

function CommentItem({ comment }: { comment: Comment }) {
  return (
    <li className={clsx('rounded-md border px-3 py-2 text-sm', comment.mine ? 'border-indigo-100 bg-indigo-50/40' : 'border-slate-200 bg-white')}>
      <div className="flex items-center gap-2 text-xs text-slate-500">
        {comment.authorAvatarUrl ? (
          <img src={comment.authorAvatarUrl} alt="" className="h-5 w-5 rounded-full" />
        ) : (
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-slate-200 text-[10px] font-semibold text-slate-600">{comment.authorDisplayName.slice(0, 1)}</span>
        )}
        <span className="font-medium text-slate-700">{comment.authorDisplayName}</span>
        {comment.mine && <span className="text-slate-400">you</span>}
        <span className="ml-auto" title={new Date(comment.created).toLocaleString()}>
          {relativeTime(comment.created)}
          {comment.updated !== comment.created && ' · edited'}
        </span>
      </div>
      <p className="mt-1 whitespace-pre-wrap text-slate-800">{comment.text}</p>
    </li>
  );
}
