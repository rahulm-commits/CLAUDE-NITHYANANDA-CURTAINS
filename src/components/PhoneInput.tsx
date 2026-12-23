import React from 'react';
import { PHONE_ERROR_MESSAGE, sanitizePhoneInput, validateAndNormalizePhone } from '../shared/phone';

interface PhoneInputProps {
  id?: string;
  value: string;
  onChange: (digits: string) => void;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  label?: string;
  showValidation?: boolean;
  className?: string;
  'aria-label'?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}

export const PhoneInput: React.FC<PhoneInputProps> = ({
  id,
  value,
  onChange,
  required = false,
  disabled = false,
  placeholder = '98765 43210',
  label,
  showValidation = true,
  className = '',
  'aria-label': ariaLabel,
  inputRef,
}) => {
  const validation = validateAndNormalizePhone(value, { required: false });
  const hasValue = value.trim().length > 0;
  const showError = showValidation && hasValue && !validation.ok;

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const cleaned = sanitizePhoneInput(e.target.value);
    onChange(cleaned);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text');
    if (pasted) {
      e.preventDefault();
      const cleaned = sanitizePhoneInput(pasted);
      onChange(cleaned);
    }
  };

  return (
    <div className={className}>
      {label && (
        <label htmlFor={id} className="block text-xs font-medium text-[#1C1917]">
          {label}
          {required ? ' *' : ''}
        </label>
      )}
      <div
        className={`mt-1 flex items-center overflow-hidden rounded-lg border bg-[#FAF8F4] focus-within:border-[#065F46] focus-within:ring-1 focus-within:ring-[#065F46]/30 ${
          showError ? 'border-red-400' : 'border-[#E4DFD5]'
        } ${disabled ? 'opacity-60' : ''}`}
      >
        <span className="select-none border-r border-[#E4DFD5] bg-[#F2EFE9] px-2.5 py-2 font-mono text-xs font-medium text-[#57534E] min-h-[42px] inline-flex items-center">
          +91
        </span>
        <input
          ref={inputRef}
          id={id}
          type="tel"
          inputMode="numeric"
          autoComplete="tel"
          required={required}
          disabled={disabled}
          value={value}
          onChange={handleChange}
          onPaste={handlePaste}
          placeholder={placeholder}
          aria-label={ariaLabel || label || 'Phone number'}
          aria-invalid={showError}
          className="w-full bg-transparent px-3 py-2 font-mono text-sm text-[#1C1917] outline-none min-h-[42px]"
        />
      </div>
      {showError && (
        <p className="mt-1 text-[11px] font-medium text-red-700">{PHONE_ERROR_MESSAGE}</p>
      )}
    </div>
  );
};
