import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

interface AppDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  titleId: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidth?: string;
  dismissible?: boolean;
}

export const AppDialog: React.FC<AppDialogProps> = ({
  open,
  onClose,
  title,
  titleId,
  children,
  footer,
  maxWidth,
  dismissible = true,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Fallback light-dismiss where <dialog closedby="any"> is unsupported (e.g. Safari)
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !dismissible || 'closedBy' in HTMLDialogElement.prototype) return;

    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    let pressedOutside = false;
    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, [dismissible]);

  return (
    <dialog
      ref={dialogRef}
      className="app-dialog"
      aria-labelledby={titleId}
      style={maxWidth ? { maxInlineSize: maxWidth } : undefined}
      {...({ closedby: dismissible ? 'any' : 'none' } as Record<string, string>)}
      onCancel={(event) => { if (!dismissible) event.preventDefault(); }}
      onClose={(e) => {
        e.currentTarget.returnValue = '';
        if (open && !e.currentTarget.open) onClose();
      }}
    >
      {open && (
        <div className="dialog-inner">
          <div className="dialog-header">
            <h1 id={titleId}>{title}</h1>
            <button
              type="button"
              className="icon-pill-btn"
              aria-label={`Close ${title}`}
              disabled={!dismissible}
              onClick={() => dialogRef.current?.close()}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
          <div className="dialog-body">{children}</div>
          {footer && <div className="dialog-footer">{footer}</div>}
        </div>
      )}
    </dialog>
  );
};
