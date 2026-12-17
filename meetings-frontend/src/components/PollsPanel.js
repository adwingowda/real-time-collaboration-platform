import React, { useState } from 'react';
import { BarChart2, Plus, X } from 'lucide-react';
import toast from 'react-hot-toast';

const PollsPanel = ({ polls, user, socket }) => {
  const [showCreate, setShowCreate] = useState(false);
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);

  const handleAddOption = () => {
    if (options.length < 6) {
      setOptions([...options, '']);
    }
  };

  const handleOptionChange = (index, val) => {
    const next = [...options];
    next[index] = val;
    setOptions(next);
  };

  const handleCreatePoll = (e) => {
    e.preventDefault();
    const cleanOptions = options.map((o) => o.trim()).filter(Boolean);
    if (!question.trim() || cleanOptions.length < 2) {
      toast.error('Enter a question and at least 2 options');
      return;
    }

    socket?.emit('create-poll', {
      question: question.trim(),
      options: cleanOptions,
    });
    setQuestion('');
    setOptions(['', '']);
    setShowCreate(false);
  };

  const handleVote = (pollId, optionId) => {
    socket?.emit('vote-poll', { pollId, optionId });
  };

  return (
    <div className="sidebar-panel">
      <button
        type="button"
        className="panel-primary-btn"
        onClick={() => setShowCreate((prev) => !prev)}
      >
        {showCreate ? <X size={15} /> : <Plus size={15} />}
        {showCreate ? 'Cancel' : 'New Live Poll'}
      </button>

      {showCreate && (
        <form className="poll-create-form" onSubmit={handleCreatePoll}>
          <input
            type="text"
            placeholder="Ask a question..."
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            required
          />
          {options.map((opt, idx) => (
            <input
              key={idx}
              type="text"
              placeholder={`Option ${idx + 1}`}
              value={opt}
              onChange={(e) => handleOptionChange(idx, e.target.value)}
              required={idx < 2}
            />
          ))}
          <div className="poll-form-actions">
            {options.length < 6 && (
              <button type="button" className="poll-secondary-btn" onClick={handleAddOption}>
                + Add Option
              </button>
            )}
            <button type="submit" className="poll-submit-btn">
              Launch Poll
            </button>
          </div>
        </form>
      )}

      <div className="panel-list">
        {polls.length === 0 ? (
          <div className="empty-hint">
            <BarChart2 size={20} />
            <p>No active polls yet. Create one to gather instant feedback.</p>
          </div>
        ) : (
          polls.map((poll) => {
            const totalVotes = poll.options.reduce((sum, o) => sum + o.voters.length, 0);
            return (
              <div key={poll.id} className="poll-card">
                <div className="poll-question">{poll.question}</div>
                <div className="poll-meta">
                  by {poll.createdBy} • {totalVotes} vote{totalVotes === 1 ? '' : 's'}
                </div>
                <div className="poll-options">
                  {poll.options.map((opt) => {
                    const count = opt.voters.length;
                    const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
                    const voted = opt.voters.includes(user?.id);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        className={`poll-option-btn ${voted ? 'voted' : ''}`}
                        onClick={() => handleVote(poll.id, opt.id)}
                      >
                        <div className="poll-option-fill" style={{ width: `${pct}%` }} />
                        <span className="poll-option-text">{opt.text}</span>
                        <span className="poll-option-pct">{pct}%</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

export default PollsPanel;
