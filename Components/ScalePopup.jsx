import { useRef } from "react";

const ScalePopup = ({ handleScaleInput, onCancel }) => {
    const scaleInput = useRef()
    function handleScale() {
        handleScaleInput(scaleInput.current?.value)
    }
    function handleKeyDown(e) {
        if (e.key === 'Enter') {
            e.preventDefault()
            handleScale()
        } else if (e.key === 'Escape') {
            e.preventDefault()
            onCancel?.()
        }
    }
    return (
      <div className="fixed inset-0 flex items-center justify-center bg-black bg-opacity-50 z-50">
        <div className="bg-white p-4 rounded-lg shadow-lg text-black min-w-[280px]">
          <h2 className="text-lg font-bold mb-2">Enter Length of Line (m)</h2>
          <input
            ref={scaleInput}
            autoFocus
            type="text"
            onKeyDown={handleKeyDown}
            className="w-full border border-gray-300 px-3 py-2 rounded-md mb-4"
            placeholder="Enter scale line length (m)"
          />
          <div className="flex items-center justify-end gap-2">
            {onCancel && (
              <button
                type="button"
                className="px-4 py-2 bg-gray-200 hover:bg-gray-300 text-gray-800 rounded-lg"
                onClick={onCancel}
              >
                Cancel / Redraw
              </button>
            )}
            <button
              type="button"
              className="px-4 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-lg"
              onClick={handleScale}
            >
              Enter
            </button>
          </div>
        </div>
      </div>
    );
  };
  
  export default ScalePopup;