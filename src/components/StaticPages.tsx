import React, { useState } from 'react';
import { ArrowLeft, CheckCircle2, Mail, ShieldCheck } from 'lucide-react';
import type { AppRoute } from '../types/govcareer.ts';

interface StaticPageProps {
  page: 'about' | 'contact' | 'privacy' | 'terms';
  onNavigate: (route: AppRoute) => void;
}

export const StaticPages: React.FC<StaticPageProps> = ({ page, onNavigate }) => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const handleContactSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.includes('@') || message.trim().length < 10) return;
    setSubmitted(true);
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
      <button
        type="button"
        onClick={() => onNavigate('home')}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-950 mb-8 cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to home
      </button>

      {page === 'about' && (
        <article className="space-y-8">
          <header className="space-y-3 border-b border-slate-200 pb-6">
            <p className="text-xs font-medium text-indigo-800">Independent Career Platform</p>
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-950">
              About GovCareer
            </h1>
            <p className="text-base text-slate-600 leading-relaxed">
              GovCareer is built to help every Indian student, graduate, tradesperson, researcher, and working professional discover genuine opportunities with clear eligibility guidance and real official application links.
            </p>
          </header>

          <section className="grid sm:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2">
              <h2 className="font-display text-lg font-semibold text-slate-950">01. Zero Fabricated Listings</h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                AI-assisted extraction only prepares draft entries in a moderation queue. Authorised reviewers compare every record against the official source notification before publishing. Sample records used for testing are explicitly marked TEST DATA.
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2">
              <h2 className="font-display text-lg font-semibold text-slate-950">02. Every Education Background</h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Coverage spans 8th, 10th, 12th (MPC, BiPC, MEC, CEC, HEC), ITI, Diploma, BA/BSc/BCom/BBA/BCA, BTech/BE, MBBS/BPharm/Nursing/BEd, PG degrees, GATE, PhD, fellowships, and professional certifications.
              </p>
            </div>
          </section>

          <section className="bg-slate-900 text-slate-100 rounded-xl p-6 sm:p-8 flex items-start gap-4">
            <ShieldCheck className="w-6 h-6 text-sky-400 shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              <h2 className="font-display text-base font-semibold">Official Independence Notice</h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                GovCareer is an independent career discovery platform and is not affiliated with UPSC, SSC, RRB, IBPS, NTA, or any Central or State Government ministry. Applications always take place directly on the recruiting authority's official website.
              </p>
            </div>
          </section>
        </article>
      )}

      {page === 'contact' && (
        <div className="space-y-8">
          <header className="space-y-2 border-b border-slate-200 pb-6">
            <h1 className="font-display text-3xl font-bold tracking-tight text-slate-950">Contact GovCareer</h1>
            <p className="text-base text-slate-600">
              Submit feedback, suggest an official recruitment source, or flag a broken portal URL.
            </p>
          </header>

          {submitted ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 space-y-3">
              <CheckCircle2 className="w-7 h-7 text-emerald-700" />
              <h2 className="font-display text-lg font-semibold text-slate-950">Message noted</h2>
              <p className="text-sm text-slate-600">
                Thank you, {name}. To report a specific broken job URL directly to moderators, use the "Report incorrect link" option on any opportunity detail page while signed in.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSubmitted(false);
                  setName('');
                  setEmail('');
                  setMessage('');
                }}
                className="text-sm font-medium text-indigo-800 hover:underline cursor-pointer"
              >
                Send another message
              </button>
            </div>
          ) : (
            <form onSubmit={handleContactSubmit} className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-5">
              <div className="grid sm:grid-cols-2 gap-5">
                <div>
                  <label className="block text-sm font-medium text-slate-800 mb-1.5" htmlFor="c-name">
                    Full name
                  </label>
                  <input
                    id="c-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700"
                    placeholder="Your name"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-800 mb-1.5" htmlFor="c-email">
                    Email address
                  </label>
                  <input
                    id="c-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700"
                    placeholder="you@example.com"
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-800 mb-1.5" htmlFor="c-msg">
                  How can we help?
                </label>
                <textarea
                  id="c-msg"
                  rows={5}
                  required
                  minLength={10}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-700"
                  placeholder="Share a source URL to add, report a data issue, or ask about platform features."
                />
              </div>
              <div className="flex items-center justify-between gap-4 pt-2">
                <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                  <Mail className="w-3.5 h-3.5" />
                  Never send Aadhaar, PAN, or passwords.
                </span>
                <button
                  type="submit"
                  className="px-5 py-2.5 text-sm font-medium bg-indigo-800 text-white rounded-lg hover:bg-indigo-900 transition-colors cursor-pointer"
                >
                  Submit inquiry
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {page === 'privacy' && (
        <article className="space-y-6 text-sm text-slate-700 leading-relaxed">
          <header className="border-b border-slate-200 pb-6 space-y-2">
            <h1 className="font-display text-3xl font-bold tracking-tight text-slate-950">Privacy Policy</h1>
            <p className="text-slate-500 text-xs">Data minimisation standard for GovCareer users</p>
          </header>
          <p>
            GovCareer collects only the profile details you voluntarily provide to evaluate opportunity eligibility — such as qualifications, streams, marks/CGPA, date of birth (optional, used only for age-limit checks), state/domicile, skills, certifications, and examination scores.
          </p>
          <p>
            We never request Aadhaar numbers, PAN cards, bank details, or government identity documents for ordinary account creation or job discovery.
          </p>
          <p>
            Personal profile records are isolated in Firestore so only you (and authorised platform administrators for account safety) can access your private profile. You may update or remove optional fields at any time from your Career Profile page.
          </p>
        </article>
      )}

      {page === 'terms' && (
        <article className="space-y-6 text-sm text-slate-700 leading-relaxed">
          <header className="border-b border-slate-200 pb-6 space-y-2">
            <h1 className="font-display text-3xl font-bold tracking-tight text-slate-950">Terms & Conditions</h1>
            <p className="text-slate-500 text-xs">Independent information platform usage terms</p>
          </header>
          <p>
            GovCareer provides discovery, rule-based eligibility pre-checks, deadline tracking, and links to original recruitment sources. GovCareer is free for candidates and does not accept recruitment applications or fees on behalf of any employer or government agency.
          </p>
          <p>
            Eligibility outputs ("Eligible", "Needs verification", "Not eligible", "Future eligibility") are informational aids. The recruiting authority makes the final determination according to the official notification PDF and subsequent corrigenda.
          </p>
          <p>
            Users must not attempt to bypass authentication, manipulate verification states, or submit fabricated opportunity URLs.
          </p>
        </article>
      )}
    </div>
  );
};
