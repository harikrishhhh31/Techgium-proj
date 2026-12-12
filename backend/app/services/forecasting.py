import math
from datetime import date, timedelta
from typing import Optional, Dict, Any, List
import numpy as np
import pandas as pd
from sqlalchemy.orm import Session
from sklearn.ensemble import GradientBoostingRegressor
from sklearn.metrics import mean_absolute_error, mean_squared_error
from app.models.models import DemandHistory, SupplierLeadTime, Inventory, PurchaseOrder, Part, EngineeringChangeRequest

def _week_start(d: date) -> date:
    return d - timedelta(days=d.weekday())

def _load_demand(db: Session, part_id: int) -> pd.DataFrame:
    rows = db.query(DemandHistory).filter(DemandHistory.part_id == part_id).order_by(DemandHistory.week_start.asc()).all()
    if not rows:
        return pd.DataFrame(columns=['week_start','demand_qty'])
    return pd.DataFrame([{'week_start': r.week_start, 'demand_qty': r.demand_qty} for r in rows])

def _make_features(df: pd.DataFrame) -> pd.DataFrame:
    df = df.copy()
    df['week_start'] = pd.to_datetime(df['week_start'])
    df = df.sort_values('week_start')
    df['weekofyear'] = df['week_start'].dt.isocalendar().week.astype(int)
    df['month'] = df['week_start'].dt.month
    df['t'] = np.arange(len(df))
    df['lag1'] = df['demand_qty'].shift(1)
    df['lag2'] = df['demand_qty'].shift(2)
    df['lag4'] = df['demand_qty'].shift(4)
    df['rolling4'] = df['demand_qty'].shift(1).rolling(4).mean()
    df['rolling8'] = df['demand_qty'].shift(1).rolling(8).mean()
    df = df.bfill().ffill()
    return df

FEATURES = ['weekofyear','month','t','lag1','lag2','lag4','rolling4','rolling8']

def _train_model(df: pd.DataFrame):
    df = _make_features(df)
    if len(df) < 12:
        # fallback: mean model
        mean_val = float(df['demand_qty'].mean()) if len(df) else 0.0
        return None, df, mean_val
    train = df.iloc[:-8] if len(df) > 16 else df.iloc[:-4]
    test = df.iloc[len(train):]
    X_train, y_train = train[FEATURES], train['demand_qty']
    X_test, y_test = test[FEATURES], test['demand_qty']
    model = GradientBoostingRegressor(random_state=42, n_estimators=120, max_depth=3, learning_rate=0.05)
    model.fit(X_train, y_train)
    preds = model.predict(X_test)
    mae = float(mean_absolute_error(y_test, preds))
    rmse = float(math.sqrt(mean_squared_error(y_test, preds)))
    # MAPE safe
    denom = np.where(y_test.values == 0, 1.0, y_test.values)
    mape = float(np.mean(np.abs((y_test.values - preds) / denom)) * 100)
    residuals = (y_test.values - preds).tolist()
    return {
        'model': model,
        'mae': mae,
        'rmse': rmse,
        'mape': mape,
        'residuals': residuals,
        'train_size': len(train),
        'test_size': len(test),
    }, df, None

def forecast_demand(db: Session, part_id: int, horizon_weeks: int = 26, demand_multiplier: float = 1.0) -> Dict[str, Any]:
    horizon_weeks = max(1, min(52, int(horizon_weeks)))
    hist = _load_demand(db, part_id)
    part = db.get(Part, part_id)
    if hist.empty:
        # no history - return flat zero forecast
        today = date.today()
        preds = []
        for i in range(horizon_weeks):
            ws = _week_start(today + timedelta(weeks=i+1))
            preds.append({'week_start': ws.isoformat(), 'forecast_qty': 0.0, 'lower': 0.0, 'upper': 0.0})
        return {
            'part_id': part_id,
            'part_number': part.part_number if part else None,
            'horizon_weeks': horizon_weeks,
            'model': 'none',
            'metrics': None,
            'forecast': preds,
            'history_points': 0,
            'warning': 'No demand history available; forecast is zero.'
        }

    trained, df_feat, mean_val = _train_model(hist)
    history = [{'week_start': pd.to_datetime(r['week_start']).date().isoformat(), 'demand_qty': float(r['demand_qty'])} for _, r in hist.iterrows()]

    last_df = _make_features(hist)
    # Build iterative forecast
    preds = []
    residual_std = 0.0
    metrics = None
    model_name = 'fallback_mean'
    model = None
    if trained is None:
        model_name = 'mean_fallback'
        base = float(mean_val or 0.0)
        residual_std = float(last_df['demand_qty'].std()) if len(last_df) > 1 else base * 0.2
    else:
        model = trained['model']
        model_name = 'GradientBoostingRegressor'
        residuals = np.array(trained['residuals'])
        residual_std = float(np.std(residuals)) if len(residuals) > 1 else float(trained['mae'])
        metrics = {
            'mae': round(trained['mae'], 4),
            'rmse': round(trained['rmse'], 4),
            'mape_percent': round(trained['mape'], 4),
            'train_size': trained['train_size'],
            'test_size': trained['test_size'],
            'notes': 'Evaluated on a holdout tail split (time-ordered). Synthetic data limits real-world validity.'
        }

    # iterative predictions using last known values
    work = last_df.copy()
    last_date = pd.to_datetime(work['week_start'].max())
    # prepare recent demand list for lags
    demand_list = work['demand_qty'].astype(float).tolist()
    for i in range(horizon_weeks):
        next_date = last_date + timedelta(weeks=i+1)
        row = {
            'week_start': next_date,
            'weekofyear': int(next_date.isocalendar()[1]),
            'month': int(next_date.month),
            't': len(demand_list),
            'lag1': demand_list[-1] if len(demand_list) >= 1 else 0.0,
            'lag2': demand_list[-2] if len(demand_list) >= 2 else demand_list[-1],
            'lag4': demand_list[-4] if len(demand_list) >= 4 else demand_list[-1],
            'rolling4': float(np.mean(demand_list[-4:])),
            'rolling8': float(np.mean(demand_list[-8:])),
        }
        if model is not None:
            X = pd.DataFrame([row])[FEATURES]
            yhat = float(model.predict(X)[0])
        else:
            # seasonal-ish mean fallback using same week-of-year average if available
            same_week = work[work['weekofyear'] == row['weekofyear']]
            yhat = float(same_week['demand_qty'].mean()) if not same_week.empty else float(mean_val or 0.0)
        yhat = max(0.0, yhat * demand_multiplier)
        # uncertainty grows with horizon slightly
        sigma = residual_std * (1.0 + 0.02 * i)
        lower = max(0.0, yhat - 1.28 * sigma)  # ~80% interval
        upper = max(0.0, yhat + 1.28 * sigma)
        preds.append({
            'week_start': _week_start(next_date.date()).isoformat(),
            'forecast_qty': round(yhat, 2),
            'lower': round(lower, 2),
            'upper': round(upper, 2)
        })
        demand_list.append(yhat)

    return {
        'part_id': part_id,
        'part_number': part.part_number if part else None,
        'part_name': part.name if part else None,
        'horizon_weeks': horizon_weeks,
        'model': model_name,
        'demand_multiplier': demand_multiplier,
        'metrics': metrics,
        'forecast': preds,
        'history': history[-52:],
        'history_points': len(history)
    }

def forecast_lead_time(db: Session, supplier_id: int, part_id: Optional[int] = None) -> Dict[str, Any]:
    q = db.query(SupplierLeadTime).filter(SupplierLeadTime.supplier_id == supplier_id)
    if part_id:
        q = q.filter(SupplierLeadTime.part_id == part_id)
    rows = q.order_by(SupplierLeadTime.reported_date.asc()).all()
    if not rows:
        return {'supplier_id': supplier_id, 'part_id': part_id, 'predicted_lead_time_days': None, 'confidence': 'none', 'history_points': 0}
    vals = np.array([r.lead_time_days for r in rows], dtype=float)
    # simple robust estimate: weighted recent average
    weights = np.linspace(0.5, 1.0, len(vals))
    pred = float(np.average(vals, weights=weights))
    std = float(np.std(vals)) if len(vals) > 1 else 0.0
    on_time_rate = float(np.mean([1.0 if r.on_time else 0.0 for r in rows]))
    p50 = float(np.percentile(vals, 50))
    p90 = float(np.percentile(vals, 90))
    return {
        'supplier_id': supplier_id,
        'part_id': part_id,
        'predicted_lead_time_days': round(pred, 2),
        'p50_days': round(p50, 2),
        'p90_days': round(p90, 2),
        'std_days': round(std, 2),
        'on_time_rate': round(on_time_rate, 4),
        'history_points': len(rows),
        'model': 'weighted_historical_average',
        'notes': 'Lead-time model uses weighted historical average with percentile bands; not a causal model.'
    }

def predict_shortage(db: Session, ecr_id: int, horizon_weeks: int = 26, demand_multiplier: float = 1.0, lead_time_delta_days: int = 0, effective_date_override: Optional[date] = None) -> Dict[str, Any]:
    ecr = db.get(EngineeringChangeRequest, ecr_id)
    if not ecr:
        raise ValueError('ECR not found')
    old_part = db.get(Part, ecr.old_part_id) if ecr.old_part_id else None
    new_part = db.get(Part, ecr.new_part_id) if ecr.new_part_id else None
    effective_date = effective_date_override or ecr.effective_date
    today = date.today()

    def part_forecast(part):
        if not part:
            return None
        fc = forecast_demand(db, part.id, horizon_weeks=horizon_weeks, demand_multiplier=demand_multiplier)
        inv = db.query(Inventory).filter(Inventory.part_id == part.id).first()
        on_hand = float(inv.on_hand - inv.reserved) if inv else 0.0
        in_transit = float(inv.in_transit) if inv else 0.0
        safety = float(inv.safety_stock) if inv else 0.0
        pos = db.query(PurchaseOrder).filter(PurchaseOrder.part_id == part.id, PurchaseOrder.status == 'open').all()
        # build supply arrivals by week
        supply_by_week = {}
        for po in pos:
            eta = po.expected_date + timedelta(days=lead_time_delta_days)
            ws = _week_start(eta).isoformat()
            supply_by_week[ws] = supply_by_week.get(ws, 0.0) + float(po.quantity - po.quantity_received)

        projected = on_hand + in_transit
        proj_rows = []
        shortage_week = None
        for row in fc['forecast']:
            ws = row['week_start']
            supply = supply_by_week.get(ws, 0.0)
            projected = projected + supply - row['forecast_qty']
            is_post_change = bool(effective_date and date.fromisoformat(ws) >= effective_date)
            shortage = projected < safety
            if shortage and shortage_week is None and (new_part is None or (part.id == new_part.id and is_post_change) or (part.id == old_part.id and not is_post_change)):
                shortage_week = ws
            proj_rows.append({
                'week_start': ws,
                'forecast_demand': row['forecast_qty'],
                'supply_arrival': round(supply,2),
                'projected_available': round(projected,2),
                'safety_stock': safety,
                'shortage': shortage,
                'phase': 'post-change' if is_post_change else 'pre-change'
            })
        return {
            'part_id': part.id,
            'part_number': part.part_number,
            'part_name': part.name,
            'starting_available': round(on_hand + in_transit,2),
            'safety_stock': safety,
            'forecast': fc,
            'projection': proj_rows,
            'first_shortage_week': shortage_week,
            'supply_adjusted_by_days': lead_time_delta_days
        }

    old_fc = part_forecast(old_part)
    new_fc = part_forecast(new_part)
    # determine overall answer
    will_shortage = False
    when = None
    if new_fc and new_fc['first_shortage_week']:
        # only count post-change shortages for new part
        for row in new_fc['projection']:
            if row['phase'] == 'post-change' and row['shortage']:
                will_shortage = True
                when = row['week_start']
                break
    # also flag pre-change old shortage
    old_shortage_when = None
    if old_fc:
        for row in old_fc['projection']:
            if row['phase'] == 'pre-change' and row['shortage']:
                old_shortage_when = row['week_start']
                break

    # evaluation summary (based on holdout metrics where available)
    eval_summary = {}
    if old_fc and old_fc['forecast'].get('metrics'):
        eval_summary[old_fc['part_number']] = old_fc['forecast']['metrics']
    if new_fc and new_fc['forecast'].get('metrics'):
        eval_summary[new_fc['part_number']] = new_fc['forecast']['metrics']

    # shortage detection metrics (simple backtest on history tail) - honest
    shortage_eval = _evaluate_shortage_detection(db, new_part.id if new_part else (old_part.id if old_part else None))

    return {
        'ecr_id': ecr_id,
        'effective_date': effective_date.isoformat() if effective_date else None,
        'horizon_weeks': horizon_weeks,
        'demand_multiplier': demand_multiplier,
        'lead_time_delta_days': lead_time_delta_days,
        'will_cause_shortage_post_change': will_shortage,
        'predicted_shortage_week': when,
        'old_part_pre_change_shortage_week': old_shortage_when,
        'old_part': old_fc,
        'new_part': new_fc,
        'evaluation': {
            'forecast_metrics': eval_summary,
            'shortage_detection_backtest': shortage_eval
        },
        'assumptions': [
            'Demand forecast uses GradientBoostingRegressor on lag/seasonal features (synthetic-history trained).',
            'Uncertainty bands are residual-based approximations (80% interval), not full probabilistic posterior.',
            'Lead-time delta shifts PO expected dates uniformly.',
            'Projection compares projected available to safety stock.'
        ]
    }

def _evaluate_shortage_detection(db: Session, part_id: Optional[int]) -> Dict[str, Any]:
    if not part_id:
        return {'available': False, 'reason': 'No part id'}
    hist = _load_demand(db, part_id)
    if len(hist) < 20:
        return {'available': False, 'reason': 'Insufficient history for backtest'}
    df = hist.sort_values('week_start')
    # backtest last 8 weeks: predict using mean of previous as naive baseline
    tail = df.tail(8)
    head = df.iloc[:-8]
    baseline = float(head['demand_qty'].mean())
    actual = tail['demand_qty'].values
    # define "shortage event" as demand > baseline*1.1 (proxy) - transparent proxy
    threshold = baseline * 1.1
    actual_flags = (actual > threshold).astype(int)
    pred_flags = (np.full_like(actual, baseline) > threshold).astype(int)  # naive
    # better: use model prediction
    try:
        trained, _, _ = _train_model(head.reset_index(drop=True))
        if trained:
            feat = _make_features(df).tail(8)
            preds = trained['model'].predict(feat[FEATURES])
            pred_flags = (preds > threshold).astype(int)
        tp = int(((pred_flags==1)&(actual_flags==1)).sum())
        fp = int(((pred_flags==1)&(actual_flags==0)).sum())
        fn = int(((pred_flags==0)&(actual_flags==1)).sum())
        precision = tp/(tp+fp) if (tp+fp)>0 else None
        recall = tp/(tp+fn) if (tp+fn)>0 else None
        return {
            'available': True,
            'method': 'holdout backtest with threshold=mean(head)*1.1 as shortage proxy',
            'threshold': round(threshold,2),
            'precision': round(precision,4) if precision is not None else None,
            'recall': round(recall,4) if recall is not None else None,
            'tp': tp, 'fp': fp, 'fn': fn,
            'notes': 'Proxy metric on synthetic data; demonstrates evaluation plumbing, not production accuracy.'
        }
    except Exception as e:
        return {'available': False, 'reason': str(e)}
