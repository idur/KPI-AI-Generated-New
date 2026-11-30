import { useState, useEffect } from 'react';
import { supabase } from './supabaseClient';

export interface TokenState {
    freeTokens: number;
    paidTokens: number;
    lastResetDate: string; // YYYY-MM-DD
    role?: 'admin' | 'user';
    email?: string;
    status?: 'invited' | 'active';
    mayarBalance?: number;
    mayarSpentTokens?: number;
    mayarCustomerId?: string;
    mayarAvailableTokens?: number;
    legacyPaidTokens?: number;
}

const STORAGE_KEY = 'kpi_app_tokens';

// Mayar Configuration (Replace with actual IDs)
export const MAYAR_CONFIG = {
    productId: "ff8836aa-711c-4481-aa36-e2fccc210c3a",
    paymentUrl: "https://betterandco.myr.id/pl/librarykpi",
    membershipTierId: "" 
};

// Fallback to localStorage for offline/unauthenticated state
const getLocalTokenState = (): TokenState => {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return { freeTokens: 10, paidTokens: 0, lastResetDate: new Date().toISOString().split('T')[0], role: 'user', mayarBalance: 0, mayarSpentTokens: 0 };
    try {
        return JSON.parse(stored);
    } catch {
        return { freeTokens: 10, paidTokens: 0, lastResetDate: new Date().toISOString().split('T')[0], role: 'user', mayarBalance: 0, mayarSpentTokens: 0 };
    }
};


// Sync Balance with Mayar
export const syncMayarBalance = async (userId: string): Promise<number | null> => {
    try {
        const { data, error } = await supabase.functions.invoke('mayar-balance', {
            body: {
                productId: MAYAR_CONFIG.productId,
                membershipTierId: MAYAR_CONFIG.membershipTierId || undefined
            }
        });

        if (error) {
            console.warn('[Mayar] Failed to sync balance:', error, data);
            return null;
        }

        if (data && data.error) {
            const stage = (data.error as any)?.stage;
            const status = (data.error as any)?.status;
            const message = (data.error as any)?.message;
            console.warn('[Mayar] Balance endpoint returned error:', { stage, status, message, raw: (data.error as any)?.raw });
            return null;
        }

        if (data && typeof data.customerBalance === 'number') {
            console.log('[Mayar] Balance synced (credit):', data.customerBalance);
            return data.customerBalance;
        }

        console.warn('[Mayar] Unexpected balance response shape:', data);
        
        return null;
    } catch (err) {
        console.error('[Mayar] Sync error:', err);
        return null;
    }
};

// Cloud-based token state management.
// The browser only READS user_tokens. Every write (row creation, email sync,
// Mayar balance snapshot, spending) happens server-side:
//   - ensure_my_token_row() RPC creates the row / syncs the email
//   - the mayar-balance edge function records the Mayar balance snapshot
//   - /api/generate-kpis deducts tokens via the spend_tokens RPC
export const getTokenState = async (): Promise<TokenState> => {
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
        // Fallback to localStorage if not authenticated
        return getLocalTokenState();
    }

    let { data, error } = await supabase
        .from('user_tokens')
        .select('*')
        .eq('user_id', user.id)
        .maybeSingle();

    if (!error && (!data || (user.email && data.email !== user.email))) {
        const { error: ensureError } = await supabase.rpc('ensure_my_token_row');
        if (ensureError) {
            console.warn('[TokenService] ensure_my_token_row failed:', ensureError);
        } else {
            ({ data, error } = await supabase
                .from('user_tokens')
                .select('*')
                .eq('user_id', user.id)
                .maybeSingle());
        }
    }

    // The edge function also stores the fetched balance as mayar_last_balance.
    const mayarBalance = data?.mayar_customer_id ? await syncMayarBalance(user.id) : null;

    if (error || !data) {
        console.warn('[TokenService] No token row available:', error);
        return {
            freeTokens: 0,
            paidTokens: 0,
            lastResetDate: new Date().toISOString().split('T')[0],
            role: 'user',
            email: user.email,
            mayarBalance: 0,
            mayarSpentTokens: 0
        };
    }

    // Mayar `customerBalance` is treated as CREDIT count (same unit as our Paid Tokens)
    const mayarBalanceCredits = mayarBalance !== null
        ? mayarBalance
        : (typeof data.mayar_last_balance === 'number' ? data.mayar_last_balance : 0);
    const totalMayarTokens = Math.max(0, Math.floor(mayarBalanceCredits));
    const spentMayarTokens = data.mayar_spent_tokens || 0;
    const effectiveMayarTokens = Math.max(0, totalMayarTokens - spentMayarTokens);

    return {
        freeTokens: data.free_tokens,
        paidTokens: (data.paid_tokens || 0) + effectiveMayarTokens, // legacy paid + Mayar available
        lastResetDate: data.last_reset_date,
        role: data.role || 'user',
        email: data.email,
        status: data.status || 'active',
        mayarBalance: mayarBalanceCredits,
        mayarSpentTokens: spentMayarTokens
    };
};

export interface TokenTransaction {
    id: string;
    user_id: string;
    amount: number;
    type: 'DAILY_RESET' | 'PURCHASE' | 'SPEND';
    description: string;
    created_at: string;
}

export const getTokenHistory = async (): Promise<TokenTransaction[]> => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return [];

    const { data, error } = await supabase
        .from('token_transactions')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false });

    if (error) {
        console.error('[TokenService] Error fetching history:', error);
        return [];
    }

    return data || [];
};

// This function is deprecated for RECURRING resets, but kept for fetching state consistent naming in App.tsx
// It now only ensures the token state exists.
export const checkDailyReset = async (): Promise<TokenState> => {
    return await getTokenState();
};

export const getTotalTokens = async (): Promise<number> => {
    const state = await checkDailyReset();
    return state.freeTokens + state.paidTokens;
};

// Token spending is done server-side by /api/generate-kpis (spend_tokens RPC).
// Purchases arrive via the Mayar webhook / mayar-balance edge function.

// React Hook for easy usage
export const useTokens = () => {
    const [tokens, setTokens] = useState<number>(0);
    const [free, setFree] = useState<number>(0);
    const [paid, setPaid] = useState<number>(0);
    const [loading, setLoading] = useState(true);

    const refresh = async () => {
        setLoading(true);
        try {
            const state = await checkDailyReset();
            setTokens(state.freeTokens + state.paidTokens);
            setFree(state.freeTokens);
            setPaid(state.paidTokens);
        } catch (error) {
            console.error('Error refreshing tokens:', error);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        refresh();

        // Listen to storage events (other tabs) AND custom event (same tab)
        window.addEventListener('storage', refresh);
        window.addEventListener('tokens-updated', refresh);

        const onVisibility = () => {
            if (document.visibilityState === 'visible') refresh();
        };

        window.addEventListener('focus', refresh);
        document.addEventListener('visibilitychange', onVisibility);

        // Listen to auth state changes
        const { data: { subscription } } = supabase.auth.onAuthStateChange(() => {
            refresh();
        });

        return () => {
            window.removeEventListener('storage', refresh);
            window.removeEventListener('tokens-updated', refresh);
            window.removeEventListener('focus', refresh);
            document.removeEventListener('visibilitychange', onVisibility);
            subscription.unsubscribe();
        };
    }, []);

    return {
        total: tokens,
        free,
        paid,
        loading,
        refresh
    };
};
